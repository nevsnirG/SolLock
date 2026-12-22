---
title: "Time lock wallets: Bitcoin, Ethereum and Solana compared"
searchTitle: "Time lock crypto wallets: Bitcoin, Ethereum and Solana"
description: "How Bitcoin script locks, Ethereum contracts and Solana's native lockup each time-lock crypto, who can break each one, and what to check before you trust one."
published: 2026-11-09
updated: 2026-12-22
order: 19
section: details
related: [solana-stake-account-lockup, lock-sol-vs-token-locks, crypto-time-capsule]
---

You want to lock your crypto so you can't sell it before a date. Whether that is possible depends on the coin. Seven blockchains are covered here: Bitcoin, Ethereum, Solana, the XRP Ledger, Stellar, Cardano and TON. For each one, this guide answers the same three questions: who enforces the date, who can still open the lock early, and how an ordinary person would make one.

The short answer: all seven can hold a coin until a date. On most of them the hard part is finding a safe way to make the lock, because the feature was built for developers.

The name is confusing, so first what this page is not about. It is not about files or messages that open later, and not about time lock puzzles, which are a subject in cryptography. It is also not about token lockers, which projects use to show that a team cannot sell its tokens yet: [Locking your own SOL vs token locks: which one do you need?](/learn/lock-sol-vs-token-locks) covers those.

## What makes a time lock firm

Every coin on a blockchain belongs to some address, and the blockchain's rules say who may move it. A time lock, also written timelock, adds one rule: not before this moment. Two questions decide what that rule is worth.

**Who enforces it?** It can be the network itself, a program somebody wrote, or a company that promises to wait. An app that hides the send button enforces nothing, because the recovery phrase still works in any other wallet.

**Who can make an exception?** Some locks name a person or a key that may open them early. A lock with an exception is only as firm as whoever holds it, and sometimes that is you, on a bad day.

## Bitcoin: a lock written into the coin's script

**Who enforces the date.** The network. A Bitcoin script can say that a coin may not be spent until a certain block or time. The rule is called CHECKLOCKTIMEVERIFY, and its specification, [BIP 65](https://github.com/bitcoin/bips/blob/master/bip-0065.mediawiki), says it makes a coin "unspendable until some point in the future". A second rule, [CHECKSEQUENCEVERIFY](https://github.com/bitcoin/bips/blob/master/bip-0112.mediawiki), counts from the moment the coin arrived, so it can say "ninety days after I received this".

**Who can open it early.** Nobody, if the date is the only way to spend the coin. A script can also hold a second way, such as two signatures together at any time, and then whoever has those signatures can. Read the whole script, not only the date.

**How you would do it.** With an advanced wallet that can build such scripts. Bitcoin's reference software supports them through [wallet descriptors](https://github.com/bitcoin/bitcoin/blob/master/doc/descriptors.md), a written recipe for an address. You need that recipe as well as your keys to spend the coin later, so back up both.

**What to watch.** Some wallets offer a "locktime" on a payment. That is a different thing. It delays one transaction, and until it goes through [the same coin can be spent in another one](https://developer.bitcoin.org/devguide/transactions.html#locktime-and-sequence-number). It does not stop you from selling.

## Ethereum: a lock written as a contract

**Who enforces the date.** A smart contract, which is [a program that runs on the Ethereum blockchain](https://ethereum.org/developers/docs/smart-contracts/). You send the coins to the contract and it pays them out after the date. The network makes sure the program runs as written. Whether it was written well is another matter.

**Who can open it early.** Whoever the contract allows. Many contracts have [an owner with special rights](https://ethereum.org/developers/docs/smart-contracts/security/), and although a contract's code cannot be changed by default, there are [common ways to build one that can be upgraded](https://ethereum.org/developers/docs/smart-contracts/upgrading/). Either can turn a fixed date into a flexible one.

**How you would do it.** By using a contract someone else has deployed, through its website, or by deploying your own. Deploying your own takes programming, and [costs far more in network fees](https://ethereum.org/developers/docs/smart-contracts/) than a normal payment.

**What to watch.** Bugs. Ethereum's own security guide shows [a time lock contract that can be emptied before its date](https://ethereum.org/developers/docs/smart-contracts/security/) because of a single calculation error, and it warns that an audit will not catch every bug. Ask whether the contract has an owner, whether it can be upgraded, and who has reviewed it.

## Solana: a lock built into an account type

**Who enforces the date.** The network. Solana has a native account type, the stake account, with a lockup field. Solana's [stake account reference](https://solana.com/docs/references/staking/stake-accounts) says a lockup prevents the coins from being withdrawn before a particular date or epoch. There is no separate contract to trust. [How Solana stake account lockups work](/learn/solana-stake-account-lockup) goes through it field by field.

**Who can open it early.** The custodian, an address named in the lockup. If somebody holds the key to that address, the lock has a back door. If the address provably has no key, nobody can use it. SolLock names [a published address with no key](/custodian) in every lock, and [Can you unlock Solana early?](/learn/can-you-unlock-solana-early) explains what that means for you.

**How you would do it.** With a wallet and one transaction, on [the lock page](/lock) of this site: [How to lock Solana until a date you pick](/learn/how-to-lock-solana) walks through it. Or without any website, with [Solana's command-line tool](/learn/solana-cli-stake-account-lockup).

**What to watch.** The name. A stake account sounds like staking, but a lock works without it. A SolLock lock is not staked and earns nothing.

## XRP Ledger: an escrow with a date

**Who enforces the date.** The network. [Escrow is a built-in feature](https://xrpl.org/docs/concepts/payment-types/escrow) of the XRP Ledger. You set XRP aside with a "finish after" time, and the ledger refuses to release it before then. Its own tutorial says you can use this [to set money aside for yourself or others](https://xrpl.org/docs/tutorials/payments/send-a-timed-escrow) until a specified time.

**Who can open it early.** Nobody, for an escrow that has only a finish-after time. It is [held until that time has passed](https://xrpl.org/docs/concepts/payment-types/escrow), and without an expiry time it cannot be cancelled either.

**How you would do it.** With a tool or wallet that can send the two transactions involved: one to create the escrow, one to finish it. The official tutorial uses code.

**What to watch.** The coins do not come back by themselves. After the date someone has to [send the second transaction](https://xrpl.org/docs/concepts/payment-types/escrow). Anyone may do it, and the XRP always goes to the recipient named at the start, so check that address well. An escrow can also have an expiry time, after which it can only be cancelled and the XRP returns to the sender.

## Stellar: a balance to claim later

**Who enforces the date.** The network. Stellar has [claimable balances](https://developers.stellar.org/docs/build/guides/transactions/claimable-balances): an amount set aside on the ledger, with a list of who may claim it and under which conditions. One possible condition is "not before this time".

**Who can open it early.** Only a claimant whose condition allows it. If you are the only claimant and your condition is a date, nobody can claim it before. For tokens other than Stellar's own coin there is one more party: an issuer that has kept the right to [claw a token back](https://developers.stellar.org/docs/build/guides/transactions/claimable-balances) can take it out of a claimable balance too.

**How you would do it.** With a tool that lets you set the condition. Stellar's [command-line tool](https://developers.stellar.org/docs/tools/cli/cookbook/tx-new-create-claimable-balance) can.

**What to watch.** The condition itself. Stellar's documentation says there is [no recovery](https://developers.stellar.org/docs/build/guides/transactions/claimable-balances) when none of the conditions can be met. "Before" and "not before" are one word apart, and the wrong one gives you a balance that is open now and shut later.

## Cardano: a small script with a time slot

**Who enforces the date.** The network. Cardano has [native scripts](https://developers.cardano.org/docs/developers/curriculum/smart-contracts/write-a-validator/), a simple built-in language made for shared control and time locks. A script can ask for your signature and for a moment "after" a given slot, which is how Cardano counts time.

**Who can open it early.** Nobody, if the script asks for both. As on Bitcoin, a script may contain other ways to spend, so read all of it.

**How you would do it.** With [Cardano's command-line tool](https://developers.cardano.org/docs/developers/curriculum/smart-contracts/write-a-validator/), or with software that builds the script for you. You make an address from the script and send coins to it.

**What to watch.** The direction again. Coins at an address with a "before" slot are [locked forever](https://developers.cardano.org/docs/developers/curriculum/smart-contracts/write-a-validator/) once that slot has passed.

## TON: a wallet that is itself a contract

**Who enforces the date.** A contract. TON's documentation describes a [lockup wallet](https://docs.ton.org/contracts/standard/wallets/lockup): a wallet that is a contract, and that holds its coins until a set time. One version releases everything at once, another releases it bit by bit.

**Who can open it early.** That depends on [how the wallet was set up](https://docs.ton.org/contracts/standard/wallets/lockup). The first version can hold a list of approved addresses that part of the coins may go to before the date. The second can have a setting that lets coins go to the network's own staking contract early.

**How you would do it.** By deploying the contract with the settings you want, or with a web page that does it for you.

**What to watch.** Which code you are really using. TON's documentation gives this advice for its [vesting contracts](https://docs.ton.org/contracts/standard/vesting), a close relative: check that the code matches the official version before you send anything, because a changed copy could steal the coins.

## The seven side by side

- **Bitcoin.** Enforced by the network. Early exit: none, unless the script has a second way to spend. Made with an advanced wallet.
- **Ethereum.** Enforced by a contract. Early exit: whatever the contract allows. Made through a contract's website, or by programming your own.
- **Solana.** Enforced by the network. Early exit: the custodian, or nobody when the custodian has no key. Made with a wallet and one transaction.
- **XRP Ledger.** Enforced by the network. Early exit: none with only a finish-after time. Made with a tool that supports escrow.
- **Stellar.** Enforced by the network. Early exit: only a claimant whose condition allows it. Made with a tool that sets conditions.
- **Cardano.** Enforced by the network. Early exit: none, unless the script has a second way to spend. Made with the command-line tool or similar software.
- **TON.** Enforced by a contract. Early exit: approved addresses, if any were set. Made by deploying the contract.

## What if your coin is not here, or is on an exchange?

A token usually follows the blockchain it lives on, so a token on Ethereum needs an Ethereum contract. The native lockup on Solana holds Solana itself and no tokens.

Coins on an exchange cannot be locked this way at all, because they are not in your wallet. An exchange may offer a fixed term, but then the exchange makes the rule and the exchange can change it. To lock a coin on its blockchain, you first move it to a wallet whose recovery phrase only you have.

And if no lock fits, there are softer ways to put distance between yourself and the sell button: [How to stop yourself from selling crypto in a dip](/learn/stop-selling-crypto-in-a-dip).

## What to check before you trust any time lock

- **Who holds the exception?** Ask who could move the coins before the date. "Our team, in emergencies" means it is a promise, not a lock.
- **Does it work without the company?** A lock that needs the provider's website to open is a service. A lock the blockchain enforces should open with other tools too. Ask which ones.
- **Can you verify it?** The date and the exceptions should be readable on a block explorer. On Solana both are: [How to check a Solana lock on the blockchain](/learn/verify-solana-lock-on-chain).
- **Can you try it small?** Lock a tiny amount for a day and take it out again before you trust it with more.
- **What happens to the key?** Every lock still depends on the recovery phrase of the wallet that will withdraw. The lock protects against selling, not against losing the phrase.

No time lock does anything about the price. A locked coin can fall as far as an unlocked one, and you cannot sell it on the way down. Lock only what you could do without for the whole time.

If Solana is the coin you want to lock, a [free test lock](/lock?test) shows what the network's own version feels like, with 0.01 SOL for about a day.
