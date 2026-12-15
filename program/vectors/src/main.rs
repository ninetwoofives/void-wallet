//! Prints test vectors from the reference crate so the wallet's JS signer
//! can be checked byte for byte: verifying key and signature for fixed
//! secrets, parameter, salt and digest, plus a spend digest.
use solana_pubkey::Pubkey;
use solana_winternitz::hazmat::{OneTime, SecretKey};
use solana_winternitz::{MESSAGE_LEN, primitives::{ELEMENTS_LEN, SALT_LEN}};

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

fn main() {
    let mut out = Vec::new();
    for case in 0u8..3 {
        let secrets: Vec<u8> = (0..ELEMENTS_LEN).map(|i| (i as u8).wrapping_mul(31).wrapping_add(case * 7 + 1)).collect();
        let parameter: [u8; 18] = core::array::from_fn(|i| (i as u8) ^ (0xa5 + case));
        let key = SecretKey::from_secrets(&secrets, parameter).unwrap();
        let vk = key.verifying_key();
        let digest: [u8; MESSAGE_LEN] = core::array::from_fn(|i| (i as u8).wrapping_mul(13) ^ case);
        // first salt in 0..4096 (counter salts) that hits the target sum
        let mut found = None;
        for k in 0u32..100000 {
            let mut salt = [0u8; SALT_LEN];
            salt[..4].copy_from_slice(&k.to_le_bytes());
            salt[20] = case;
            if let Some(sig) = key.sign_at_with_salt(0, &digest, &salt) { found = Some((k, sig)); break; }
        }
        let (k, sig) = found.unwrap();
        vk.verify(&digest, &sig).unwrap();
        out.push(format!(
            "{{\"secrets\":\"{}\",\"parameter\":\"{}\",\"digest\":\"{}\",\"counter\":{},\"vk\":\"{}\",\"sig\":\"{}\"}}",
            hex(&secrets), hex(&parameter), hex(&digest), k, hex(vk.as_ref()), hex(sig.as_ref())));
    }
    let p = |b: u8| Pubkey::new_from_array([b; 32]);
    let d = void_vault::spend_digest(&p(1), &p(2), &p(3), &p(4), 1_234_567_890);
    println!("{{\"cases\":[{}],\"spend\":{{\"digest\":\"{}\",\"amount\":1234567890}}}}", out.join(","), hex(&d));
}
