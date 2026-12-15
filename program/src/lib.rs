//! Void vault: SOL held behind a one-time, hash-based (post-quantum) key.
//!
//! A vault is an account owned by this program holding a 41-byte DKKW25
//! target-sum Winternitz verifying key. Spending it reveals one signature
//! over (vault, recipient, next vault, amount): the program pays `amount`
//! to the recipient, moves everything else to `next` (a fresh vault the
//! wallet opened beforehand) and leaves a tombstone that remembers `next`.
//! The key is never asked to sign again. Lamports that land on a tombstone
//! later can be forwarded to `next` by anyone, so nothing gets stranded.
//!
//! Layout (74 bytes): state (0 empty, 1 active, 2 spent) | key 41 | next 32.

use solana_account_info::AccountInfo;
use solana_program_entrypoint::entrypoint;
use solana_program_error::{ProgramError, ProgramResult};
use solana_pubkey::Pubkey;
use solana_rent::Rent;
use solana_sysvar::Sysvar;
use solana_winternitz::{PUBLIC_KEY_LEN, SIGNATURE_LEN, Signature, VerifyingKey};

entrypoint!(process_instruction);

pub const VAULT_LEN: usize = 1 + PUBLIC_KEY_LEN + 32;
pub const DOMAIN: &[u8] = b"void-vault/v1/spend";
const EMPTY: u8 = 0;
const ACTIVE: u8 = 1;
const SPENT: u8 = 2;

/// Custom errors, stable for the wallet: 1 bad signature, 2 already spent,
/// 3 next vault not active, 4 amount too large, 5 not spent, 6 wrong next.
fn err(code: u32) -> ProgramError {
    ProgramError::Custom(code)
}

/// The 32-byte digest the one-time key signs.
pub fn spend_digest(
    program: &Pubkey,
    vault: &Pubkey,
    recipient: &Pubkey,
    next: &Pubkey,
    amount: u64,
) -> [u8; 32] {
    solana_keccak_hasher::hashv(&[
        DOMAIN,
        program.as_ref(),
        vault.as_ref(),
        recipient.as_ref(),
        next.as_ref(),
        &amount.to_le_bytes(),
    ])
    .to_bytes()
}

fn check_vault(id: &Pubkey, a: &AccountInfo) -> ProgramResult {
    if a.owner != id {
        return Err(ProgramError::IncorrectProgramId);
    }
    if !a.is_writable || a.data_len() != VAULT_LEN {
        return Err(ProgramError::InvalidAccountData);
    }
    Ok(())
}

fn process_instruction(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (&tag, data) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    match tag {
        0 => init(id, accounts, data),
        1 => spend(id, accounts, data),
        2 => forward(id, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

// [0][key 41]; accounts: vault (signer, writable). The wallet allocates and
// assigns the account to this program in the same transaction.
fn init(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [vault, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    check_vault(id, vault)?;
    if !vault.is_signer {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let key = VerifyingKey::ref_from_bytes(data).map_err(|_| ProgramError::InvalidInstructionData)?;
    let mut d = vault.try_borrow_mut_data()?;
    if d[0] != EMPTY {
        return Err(ProgramError::AccountAlreadyInitialized);
    }
    d[0] = ACTIVE;
    d[1..1 + PUBLIC_KEY_LEN].copy_from_slice(key.as_bytes());
    Ok(())
}

// [1][amount 8][signature 849]; accounts: vault, recipient, next (all writable).
fn spend(id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [vault, recipient, next, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    check_vault(id, vault)?;
    check_vault(id, next)?;
    if !recipient.is_writable {
        return Err(ProgramError::InvalidAccountData);
    }
    if vault.key == next.key || vault.key == recipient.key {
        return Err(ProgramError::InvalidArgument);
    }
    if data.len() != 8 + SIGNATURE_LEN {
        return Err(ProgramError::InvalidInstructionData);
    }
    let amount = u64::from_le_bytes(data[..8].try_into().unwrap());
    let signature = Signature::ref_from_bytes(&data[8..]).map_err(|_| ProgramError::InvalidInstructionData)?;

    if next.try_borrow_data()?[0] != ACTIVE {
        return Err(err(3));
    }
    {
        let d = vault.try_borrow_data()?;
        match d[0] {
            ACTIVE => {}
            SPENT => return Err(err(2)),
            _ => return Err(ProgramError::UninitializedAccount),
        }
        let digest = spend_digest(id, vault.key, recipient.key, next.key, amount);
        VerifyingKey::ref_from_bytes(&d[1..1 + PUBLIC_KEY_LEN])
            .map_err(|_| ProgramError::InvalidAccountData)?
            .verify(&digest, signature)
            .map_err(|_| err(1))?;
    }

    let keep = Rent::get()?.minimum_balance(VAULT_LEN);
    let free = vault.lamports().checked_sub(keep).ok_or(err(4))?;
    let change = free.checked_sub(amount).ok_or(err(4))?;
    **vault.try_borrow_mut_lamports()? = keep;
    **recipient.try_borrow_mut_lamports()? = recipient.lamports().checked_add(amount).ok_or(err(4))?;
    **next.try_borrow_mut_lamports()? = next.lamports().checked_add(change).ok_or(err(4))?;

    let mut d = vault.try_borrow_mut_data()?;
    d[0] = SPENT;
    d[1 + PUBLIC_KEY_LEN..].copy_from_slice(next.key.as_ref());
    Ok(())
}

// [2]; accounts: spent vault, its recorded next. Anyone may call.
fn forward(id: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [vault, next, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    check_vault(id, vault)?;
    check_vault(id, next)?;
    {
        let d = vault.try_borrow_data()?;
        if d[0] != SPENT {
            return Err(err(5));
        }
        if &d[1 + PUBLIC_KEY_LEN..] != next.key.as_ref() {
            return Err(err(6));
        }
    }
    let keep = Rent::get()?.minimum_balance(VAULT_LEN);
    let extra = vault.lamports().saturating_sub(keep);
    if extra > 0 {
        **vault.try_borrow_mut_lamports()? = keep;
        **next.try_borrow_mut_lamports()? = next.lamports().checked_add(extra).ok_or(err(4))?;
    }
    Ok(())
}
