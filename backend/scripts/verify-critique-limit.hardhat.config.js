// Local chain for verify-critique-limit.js, posing as Sepolia. Never a live network.
module.exports = { solidity: "0.8.28", networks: { hardhat: { chainId: 11155111, allowBlocksWithSameTimestamp: true } } };
