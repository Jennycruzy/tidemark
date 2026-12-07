import { PublicKey, TransactionInstruction } from '@solana/web3.js'
import { ATA_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from './constants'
import { quoteAta, token2022Ata } from './pda'

/** Creates the associated token account if it is not there yet; does nothing if it is. */
export function createAtaIdempotent(
  payer: PublicKey,
  wallet: PublicKey,
  mint: PublicKey,
  tokenProgram: PublicKey,
  address: PublicKey,
): TransactionInstruction {
  return new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: address, isSigner: false, isWritable: true },
      { pubkey: wallet, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: tokenProgram, isSigner: false, isWritable: false },
    ],
    data: Buffer.from([1]),
  })
}

export const createQuoteAccount = (payer: PublicKey, wallet: PublicKey, quoteMint: PublicKey, tokenProgram: PublicKey = TOKEN_PROGRAM) =>
  createAtaIdempotent(payer, wallet, quoteMint, tokenProgram, quoteAta(wallet, quoteMint, tokenProgram))

export const createToken2022Account = (payer: PublicKey, wallet: PublicKey, mint: PublicKey) =>
  createAtaIdempotent(payer, wallet, mint, new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'), token2022Ata(wallet, mint))
