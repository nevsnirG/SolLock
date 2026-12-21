/**
 * Lamports of rent for a 200-byte stake account, as the network reported it on 21 December 2026. Display only, until
 * the network's own figure arrives; the transaction always uses the network's value. The network has lowered it more
 * than once, so check it again when it looks off.
 */
export const KNOWN_LOCK_RENT = 844_600n;

/** Lamports: Solana's base fee per signature; a wallet may add a priority fee on top. */
export const BASE_NETWORK_FEE = 5_000n;

export const walletOutflow = ({ amount, rent, fee }: { amount: bigint; rent: bigint; fee: bigint }) => amount + rent + fee + BASE_NETWORK_FEE;
