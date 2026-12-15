// Network settings for TESTNET and MAINNET, known tokens, prices.
export const NETS = {
  test: {
    label: 'TESTNET',
    sol: { rpc: 'https://api.devnet.solana.com', genesis: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG', name: 'devnet', tx: (id) => `https://explorer.solana.com/tx/${id}?cluster=devnet` },
    eth: { rpc: 'https://ethereum-sepolia-rpc.publicnode.com', chainId: 11155111n, name: 'sepolia', tx: (id) => `https://sepolia.etherscan.io/tx/${id}` },
    btc: { api: 'https://mempool.space/signet/api', name: 'signet', tx: (id) => `https://mempool.space/signet/tx/${id}` },
  },
  main: {
    label: 'MAINNET',
    sol: { rpc: 'https://api.mainnet-beta.solana.com', genesis: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d', name: 'solana', tx: (id) => `https://explorer.solana.com/tx/${id}` },
    eth: { rpc: 'https://ethereum-rpc.publicnode.com', chainId: 1n, name: 'ethereum', tx: (id) => `https://etherscan.io/tx/${id}` },
    btc: { api: 'https://mempool.space/api', name: 'bitcoin', tx: (id) => `https://mempool.space/tx/${id}` },
  },
};

// cg = CoinGecko id, used for prices and the send limit
export const NATIVE = {
  sol: { sym: 'SOL', decimals: 9, cg: 'solana' },
  eth: { sym: 'ETH', decimals: 18, cg: 'ethereum' },
  btc: { sym: 'BTC', decimals: 8, cg: 'bitcoin' },
};
export const KNOWN_SPL = {
  test: { '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU': { sym: 'USDC', cg: 'usd-coin', decimals: 6 } },
  main: {
    EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { sym: 'USDC', cg: 'usd-coin', decimals: 6 },
    Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { sym: 'USDT', cg: 'tether', decimals: 6 },
    So11111111111111111111111111111111111111112: { sym: 'wSOL', cg: 'solana', decimals: 9 },
    JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { sym: 'JUP', cg: 'jupiter-exchange-solana', decimals: 6 },
    DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { sym: 'BONK', cg: 'bonk', decimals: 5 },
  },
};
export const KNOWN_ERC20 = {
  test: [{ addr: '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238', sym: 'USDC', decimals: 6, cg: 'usd-coin' }],
  main: [
    { addr: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', sym: 'USDC', decimals: 6, cg: 'usd-coin' },
    { addr: '0xdac17f958d2ee523a2206206994597c13d831ec7', sym: 'USDT', decimals: 6, cg: 'tether' },
    { addr: '0x6b175474e89094c44da98b954eedeac495271d0f', sym: 'DAI', decimals: 18, cg: 'dai' },
  ],
};
export const PRICE_URL = (ids) => `https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd`;
// per-send USD caps on mainnet; 0 = off
export const LIMITS = [100, 500, 2000, 10000, 0];
