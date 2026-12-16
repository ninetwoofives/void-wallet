//! Void vault v2: SOL and SPL tokens behind rotating one-time hash-based keys.
//!
//! One vault per wallet, at a fixed PDA: ["vault", keccak(first key ‖ settings)]. The vault
//! holds SOL itself and tokens in token accounts it owns. Every action is
//! authorised by ONE signature from the current one-time key (DKKW25
//! target-sum Winternitz, solana-winternitz 0.3.0), and the signed message
//! names the next key, which replaces it. No key ever signs twice.
//!
//! Time lock: each asset may have a daily amount that can leave at once
//! ("instant"). Anything else is a request that waits `delay` seconds and can
//! be cancelled meanwhile. Limits, delay and the recovery key are fixed at
//! creation, so a thief can't loosen them.
//!
//! Recovery key: a second one-time key chain from a separate recovery code
//! that the wallet doesn't store. It can cancel every request and hand the
//! vault to a new main key, so a stolen phrase can be locked out in time.

use solana_account_info::AccountInfo;
use solana_clock::Clock;
use solana_cpi::invoke_signed;
use solana_instruction::{AccountMeta, Instruction};
use solana_program_entrypoint::entrypoint;
use solana_program_error::{ProgramError, ProgramResult};
use solana_pubkey::Pubkey;
use solana_rent::Rent;
use solana_sysvar::Sysvar;
use solana_winternitz::{PUBLIC_KEY_LEN as VK, SIGNATURE_LEN as SIG, Signature, VerifyingKey};

entrypoint!(process_instruction);

pub const DOMAIN_SPEND: &[u8] = b"void-vault/v2/spend";
pub const DOMAIN_CANCEL: &[u8] = b"void-vault/v2/cancel";
pub const DOMAIN_RECOVER: &[u8] = b"void-vault/v2/recover";
pub const MAX_LIMITS: usize = 4;
pub const MAX_PENDING: usize = 4;
pub const DAY: i64 = 86_400;
pub const MAX_DELAY: i64 = 30 * DAY;

const TOKEN: Pubkey = Pubkey::from_str_const("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const TOKEN_2022: Pubkey = Pubkey::from_str_const("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const SYSTEM: Pubkey = Pubkey::from_str_const("11111111111111111111111111111111");

// ---------- layout ----------
pub mod off {
    pub const VERSION: usize = 0;
    pub const BUMP: usize = 1;
    pub const ID: usize = 2; //   32
    pub const VK: usize = 34; //  41
    pub const SEQ: usize = 75; // 8
    pub const HAS_REC: usize = 83;
    pub const RVK: usize = 84; // 41
    pub const RSEQ: usize = 125; // 8
    pub const DELAY: usize = 133; // 8
    pub const NLIM: usize = 141;
    pub const LIMITS: usize = 142; // 4 × 56: mint 32, daily 8, spent 8, window 8
    pub const LIMIT_LEN: usize = 56;
    pub const PENDING: usize = LIMITS + 4 * LIMIT_LEN; // 366; 4 × 82: active 1, kind 1, dest 32, src 32, amount 8, ready 8
    pub const PENDING_LEN: usize = 82;
    pub const LEN: usize = PENDING + 4 * PENDING_LEN; // 694
}
pub const VAULT_LEN: usize = off::LEN;

/// Custom errors, stable for the wallet.
pub mod code {
    pub const BAD_SIGNATURE: u32 = 1;
    pub const TOO_MUCH: u32 = 4;
    pub const BAD_ADDRESS: u32 = 5;
    pub const OVER_INSTANT: u32 = 7;
    pub const NO_SLOT: u32 = 8;
    pub const NOT_READY: u32 = 9;
    pub const WRONG_DEST: u32 = 10;
    pub const NO_RECOVERY: u32 = 11;
    pub const BAD_TOKEN_ACCOUNT: u32 = 12;
    pub const EMPTY_SLOT: u32 = 13;
    pub const BAD_SETTINGS: u32 = 14;
}
fn err(c: u32) -> ProgramError {
    ProgramError::Custom(c)
}

fn keccak(parts: &[&[u8]]) -> [u8; 32] {
    solana_keccak_hasher::hashv(parts).to_bytes()
}
fn u64_at(d: &[u8], o: usize) -> u64 {
    u64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn i64_at(d: &[u8], o: usize) -> i64 {
    i64::from_le_bytes(d[o..o + 8].try_into().unwrap())
}
fn put(d: &mut [u8], o: usize, b: &[u8]) {
    d[o..o + b.len()].copy_from_slice(b)
}

/// Digest the main key signs to move `amount` from `src` (zeros = SOL) to `dest`.
#[allow(clippy::too_many_arguments)]
pub fn spend_digest(program: &Pubkey, vault: &Pubkey, seq: u64, mode: u8, dest: &Pubkey, src: &[u8; 32], amount: u64, next: &[u8]) -> [u8; 32] {
    keccak(&[DOMAIN_SPEND, program.as_ref(), vault.as_ref(), &seq.to_le_bytes(), &[mode], dest.as_ref(), src, &amount.to_le_bytes(), next])
}
pub fn cancel_digest(program: &Pubkey, vault: &Pubkey, seq: u64, slot: u8, next: &[u8]) -> [u8; 32] {
    keccak(&[DOMAIN_CANCEL, program.as_ref(), vault.as_ref(), &seq.to_le_bytes(), &[slot], next])
}
pub fn recover_digest(program: &Pubkey, vault: &Pubkey, rseq: u64, action: u8, new_seq: u64, new_vk: &[u8], next_rvk: &[u8]) -> [u8; 32] {
    keccak(&[DOMAIN_RECOVER, program.as_ref(), vault.as_ref(), &rseq.to_le_bytes(), &[action], &new_seq.to_le_bytes(), new_vk, next_rvk])
}

/// Vault id: keccak(first key ‖ settings), settings = create data after the bump.
pub fn vault_id(vk: &[u8], settings: &[u8]) -> [u8; 32] {
    keccak(&[b"void-vault/v2/id", vk, settings])
}

fn verify(vk: &[u8], digest: &[u8; 32], sig: &[u8]) -> ProgramResult {
    let vk = VerifyingKey::ref_from_bytes(vk).map_err(|_| ProgramError::InvalidAccountData)?;
    let sig = Signature::ref_from_bytes(sig).map_err(|_| ProgramError::InvalidInstructionData)?;
    vk.verify(digest, sig).map_err(|_| err(code::BAD_SIGNATURE))
}

fn check_vault(id: &Pubkey, v: &AccountInfo) -> ProgramResult {
    if v.owner != id {
        return Err(ProgramError::IncorrectProgramId);
    }
    if !v.is_writable || v.data_len() != VAULT_LEN || v.try_borrow_data()?[off::VERSION] != 2 {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}

fn process_instruction(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (&tag, data) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    match tag {
        0 => create(id, accounts, data),
        1 => spend(id, accounts, data),
        2 => execute(id, accounts, data),
        3 => cancel(id, accounts, data),
        4 => recover(id, accounts, data),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

// ---------- create ----------
// [0][vk 41][bump][has_rec][rvk 41][delay i64][n][n × (mint 32, daily u64)]
// accounts: payer (signer, w), vault (w), system program
fn create(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [payer, vault, system, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    if !payer.is_signer || *system.key != SYSTEM {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if data.len() < VK + 1 + 1 + VK + 8 + 1 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let vk = &data[..VK];
    VerifyingKey::ref_from_bytes(vk).map_err(|_| ProgramError::InvalidInstructionData)?;
    let bump = data[VK];
    let has_rec = data[VK + 1];
    let rvk = &data[VK + 2..VK + 2 + VK];
    let mut o = VK + 2 + VK;
    let delay = i64_at(data, o);
    o += 8;
    let n = data[o] as usize;
    o += 1;
    if has_rec > 1 || !(0..=MAX_DELAY).contains(&delay) || n > MAX_LIMITS || data.len() != o + n * 40 {
        return Err(err(code::BAD_SETTINGS));
    }
    // the address commits to the first key AND every setting, so nobody can
    // create this vault first with looser limits
    let vid = vault_id(vk, &data[VK + 1..]);
    let pda = Pubkey::create_program_address(&[b"vault".as_ref(), vid.as_ref(), &[bump]], id).map_err(|_| err(code::BAD_ADDRESS))?;
    if pda != *vault.key {
        return Err(err(code::BAD_ADDRESS));
    }
    let bump_b = [bump];
    let seeds: &[&[u8]] = &[b"vault", &vid, &bump_b];
    let rent = Rent::get()?.minimum_balance(VAULT_LEN);
    let sys = |data: Vec<u8>, metas: Vec<AccountMeta>, infos: &[AccountInfo]| invoke_signed(&Instruction { program_id: SYSTEM, accounts: metas, data }, infos, &[seeds]);
    if vault.lamports() == 0 {
        let mut d = vec![0u8; 52];
        d[4..12].copy_from_slice(&rent.to_le_bytes());
        d[12..20].copy_from_slice(&(VAULT_LEN as u64).to_le_bytes());
        d[20..52].copy_from_slice(id.as_ref());
        sys(d, vec![AccountMeta::new(*payer.key, true), AccountMeta::new(*vault.key, true)], &[payer.clone(), vault.clone(), system.clone()])?;
    } else {
        // someone sent lamports here first: top up, allocate, assign
        if vault.owner != &SYSTEM || vault.data_len() != 0 {
            return Err(ProgramError::AccountAlreadyInitialized);
        }
        if vault.lamports() < rent {
            let mut d = vec![2u8, 0, 0, 0];
            d.extend_from_slice(&(rent - vault.lamports()).to_le_bytes());
            sys(d, vec![AccountMeta::new(*payer.key, true), AccountMeta::new(*vault.key, false)], &[payer.clone(), vault.clone(), system.clone()])?;
        }
        let mut d = vec![8u8, 0, 0, 0];
        d.extend_from_slice(&(VAULT_LEN as u64).to_le_bytes());
        sys(d, vec![AccountMeta::new(*vault.key, true)], &[vault.clone(), system.clone()])?;
        let mut d = vec![1u8, 0, 0, 0];
        d.extend_from_slice(id.as_ref());
        sys(d, vec![AccountMeta::new(*vault.key, true)], &[vault.clone(), system.clone()])?;
    }
    let mut v = vault.try_borrow_mut_data()?;
    v[off::VERSION] = 2;
    v[off::BUMP] = bump;
    put(&mut v, off::ID, &vid);
    put(&mut v, off::VK, vk);
    v[off::HAS_REC] = has_rec;
    if has_rec == 1 {
        VerifyingKey::ref_from_bytes(rvk).map_err(|_| ProgramError::InvalidInstructionData)?;
        put(&mut v, off::RVK, rvk);
    }
    put(&mut v, off::DELAY, &delay.to_le_bytes());
    v[off::NLIM] = n as u8;
    for i in 0..n {
        let s = o + i * 40;
        let at = off::LIMITS + i * off::LIMIT_LEN;
        put(&mut v, at, &data[s..s + 32]);
        put(&mut v, at + 32, &data[s + 32..s + 40]);
    }
    Ok(())
}

// ---------- moving assets out ----------
// SOL leaves straight from the vault's lamports. Tokens always leave in two
// steps: spend records the payout (ready at once if it is within today's
// allowance), execute pays it with TransferChecked. TransferChecked works for
// Token-2022 mints with transfer fees, but it needs the mint account too, and
// a spend carrying the 849-byte signature has no room left for it.

/// The vault's token account: (its key, its mint). Must belong to the vault.
fn vault_token(vault: &AccountInfo, ta: &AccountInfo, prog: &AccountInfo) -> Result<([u8; 32], [u8; 32]), ProgramError> {
    if (*prog.key != TOKEN && *prog.key != TOKEN_2022) || ta.owner != prog.key || !ta.is_writable {
        return Err(err(code::BAD_TOKEN_ACCOUNT));
    }
    let d = ta.try_borrow_data()?;
    if d.len() < 165 || &d[32..64] != vault.key.as_ref() {
        return Err(err(code::BAD_TOKEN_ACCOUNT));
    }
    Ok((ta.key.to_bytes(), d[..32].try_into().unwrap()))
}

fn pay_sol(vault: &AccountInfo, dest: &AccountInfo, amount: u64) -> ProgramResult {
    let keep = Rent::get()?.minimum_balance(VAULT_LEN);
    let left = vault.lamports().checked_sub(amount).filter(|l| *l >= keep).ok_or(err(code::TOO_MUCH))?;
    **vault.try_borrow_mut_lamports()? = left;
    **dest.try_borrow_mut_lamports()? = dest.lamports().checked_add(amount).ok_or(err(code::TOO_MUCH))?;
    Ok(())
}

// [1][mode: 0 instant, 1 request][amount u64][next vk 41][signature 849]
// accounts: vault, dest (wallet for SOL, token account for tokens), then for tokens: vault token account, token program
fn spend(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [vault, dest, rest @ ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    check_vault(id, vault)?;
    if data.len() != 1 + 8 + VK + SIG || !dest.is_writable || dest.key == vault.key {
        return Err(ProgramError::InvalidInstructionData);
    }
    let mode = data[0];
    let amount = u64_at(data, 1);
    let next = &data[9..9 + VK];
    let sig = &data[9 + VK..];
    if mode > 1 || amount == 0 {
        return Err(ProgramError::InvalidInstructionData);
    }
    VerifyingKey::ref_from_bytes(next).map_err(|_| ProgramError::InvalidInstructionData)?;
    let (src, mint, token) = match rest {
        [] => ([0u8; 32], [0u8; 32], false),
        [ta, prog, ..] => { let (s, m) = vault_token(vault, ta, prog)?; (s, m, true) }
        _ => return Err(ProgramError::NotEnoughAccountKeys),
    };
    let now = Clock::get()?.unix_timestamp;
    {
        let mut v = vault.try_borrow_mut_data()?;
        let seq = u64_at(&v, off::SEQ);
        let digest = spend_digest(id, vault.key, seq, mode, dest.key, &src, amount, next);
        verify(&v[off::VK..off::VK + VK], &digest, sig)?;
        put(&mut v, off::VK, next);
        put(&mut v, off::SEQ, &(seq + 1).to_le_bytes());
        if mode == 0 {
            // instant: within this asset's daily allowance
            let n = v[off::NLIM] as usize;
            let i = (0..n).find(|i| v[off::LIMITS + i * off::LIMIT_LEN..][..32] == mint).ok_or(err(code::OVER_INSTANT))?;
            let at = off::LIMITS + i * off::LIMIT_LEN;
            let daily = u64_at(&v, at + 32);
            let (mut spent, mut window) = (u64_at(&v, at + 40), i64_at(&v, at + 48));
            if now - window >= DAY {
                spent = 0;
                window = now;
            }
            spent = spent.checked_add(amount).filter(|s| *s <= daily).ok_or(err(code::OVER_INSTANT))?;
            put(&mut v, at + 40, &spent.to_le_bytes());
            put(&mut v, at + 48, &window.to_le_bytes());
        }
        if mode == 1 || token {
            let slot = (0..MAX_PENDING).find(|i| v[off::PENDING + i * off::PENDING_LEN] == 0).ok_or(err(code::NO_SLOT))?;
            let at = off::PENDING + slot * off::PENDING_LEN;
            let ready = if mode == 1 { now + i64_at(&v, off::DELAY) } else { now };
            v[at] = 1;
            v[at + 1] = token as u8;
            put(&mut v, at + 2, dest.key.as_ref());
            put(&mut v, at + 34, &src);
            put(&mut v, at + 66, &amount.to_le_bytes());
            put(&mut v, at + 74, &ready.to_le_bytes());
            return Ok(());
        }
    }
    pay_sol(vault, dest, amount)
}

// [2][slot]; anyone, once ready.
// accounts: vault, dest, then for tokens: vault token account, mint, token program, and any extra accounts the mint's transfer hook needs
fn execute(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [vault, dest, rest @ ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    check_vault(id, vault)?;
    let slot = *data.first().ok_or(ProgramError::InvalidInstructionData)? as usize;
    if slot >= MAX_PENDING || !dest.is_writable {
        return Err(ProgramError::InvalidInstructionData);
    }
    let token = match rest {
        [] => None,
        [ta, mint, prog, extra @ ..] => {
            let (src, m) = vault_token(vault, ta, prog)?;
            if m != mint.key.to_bytes() || mint.owner != prog.key {
                return Err(err(code::BAD_TOKEN_ACCOUNT));
            }
            Some((src, ta, mint, prog, extra))
        }
        _ => return Err(ProgramError::NotEnoughAccountKeys),
    };
    let src = token.as_ref().map(|t| t.0).unwrap_or([0u8; 32]);
    let (amount, vid, bump) = {
        let mut v = vault.try_borrow_mut_data()?;
        let at = off::PENDING + slot * off::PENDING_LEN;
        if v[at] != 1 {
            return Err(err(code::EMPTY_SLOT));
        }
        if &v[at + 2..at + 34] != dest.key.as_ref() || v[at + 34..at + 66] != src || v[at + 1] != token.is_some() as u8 {
            return Err(err(code::WRONG_DEST));
        }
        if Clock::get()?.unix_timestamp < i64_at(&v, at + 74) {
            return Err(err(code::NOT_READY));
        }
        let amount = u64_at(&v, at + 66);
        v[at..at + off::PENDING_LEN].fill(0);
        (amount, <[u8; 32]>::try_from(&v[off::ID..off::ID + 32]).unwrap(), v[off::BUMP])
    };
    let Some((_, ta, mint, prog, extra)) = token else { return pay_sol(vault, dest, amount) };
    let decimals = *mint.try_borrow_data()?.get(44).ok_or(err(code::BAD_TOKEN_ACCOUNT))?;
    let mut d = vec![12u8]; // TransferChecked
    d.extend_from_slice(&amount.to_le_bytes());
    d.push(decimals);
    let mut metas = vec![AccountMeta::new(*ta.key, false), AccountMeta::new_readonly(*mint.key, false), AccountMeta::new(*dest.key, false), AccountMeta::new_readonly(*vault.key, true)];
    let mut infos = vec![ta.clone(), mint.clone(), dest.clone(), vault.clone()];
    for x in extra {
        metas.push(if x.is_writable { AccountMeta::new(*x.key, false) } else { AccountMeta::new_readonly(*x.key, false) });
        infos.push(x.clone());
    }
    infos.push(prog.clone());
    invoke_signed(&Instruction { program_id: *prog.key, accounts: metas, data: d }, &infos, &[&[b"vault".as_ref(), vid.as_ref(), &[bump]]])
}

// [3][slot][next vk 41][signature 849]: the main key cancels one request.
fn cancel(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [vault, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    check_vault(id, vault)?;
    if data.len() != 1 + VK + SIG || data[0] as usize >= MAX_PENDING {
        return Err(ProgramError::InvalidInstructionData);
    }
    let (slot, next, sig) = (data[0], &data[1..1 + VK], &data[1 + VK..]);
    VerifyingKey::ref_from_bytes(next).map_err(|_| ProgramError::InvalidInstructionData)?;
    let mut v = vault.try_borrow_mut_data()?;
    let seq = u64_at(&v, off::SEQ);
    verify(&v[off::VK..off::VK + VK], &cancel_digest(id, vault.key, seq, slot, next), sig)?;
    put(&mut v, off::VK, next);
    put(&mut v, off::SEQ, &(seq + 1).to_le_bytes());
    // An empty slot (the request already paid out, or recovery cleared it) is not an
    // error: the signature is spent either way, so the key must still rotate. Failing
    // here would undo the rotation and leave a signed cancel that can never land.
    let at = off::PENDING + slot as usize * off::PENDING_LEN;
    v[at..at + off::PENDING_LEN].fill(0);
    Ok(())
}

// [4][action: 0 cancel all, 1 cancel all + new main key][new seq u64][new vk 41][next recovery vk 41][signature 849]
// A move sets both the key and its counter from the signed message, so the message
// doesn't depend on spends that land meanwhile, and a retry signs the very same bytes.
fn recover(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [vault, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    check_vault(id, vault)?;
    if data.len() != 1 + 8 + VK + VK + SIG || data[0] > 1 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let action = data[0];
    let new_seq = u64::from_le_bytes(data[1..9].try_into().unwrap());
    let (new_vk, next_rvk, sig) = (&data[9..9 + VK], &data[9 + VK..9 + 2 * VK], &data[9 + 2 * VK..]);
    if action == 0 && (new_seq != 0 || new_vk.iter().any(|&b| b != 0)) {
        return Err(ProgramError::InvalidInstructionData);
    }
    VerifyingKey::ref_from_bytes(next_rvk).map_err(|_| ProgramError::InvalidInstructionData)?;
    if action == 1 {
        VerifyingKey::ref_from_bytes(new_vk).map_err(|_| ProgramError::InvalidInstructionData)?;
    }
    let mut v = vault.try_borrow_mut_data()?;
    if v[off::HAS_REC] != 1 {
        return Err(err(code::NO_RECOVERY));
    }
    let rseq = u64_at(&v, off::RSEQ);
    verify(&v[off::RVK..off::RVK + VK], &recover_digest(id, vault.key, rseq, action, new_seq, new_vk, next_rvk), sig)?;
    put(&mut v, off::RVK, next_rvk);
    put(&mut v, off::RSEQ, &(rseq + 1).to_le_bytes());
    v[off::PENDING..off::LEN].fill(0);
    if action == 1 {
        put(&mut v, off::VK, new_vk);
        put(&mut v, off::SEQ, &new_seq.to_le_bytes());
    }
    Ok(())
}
