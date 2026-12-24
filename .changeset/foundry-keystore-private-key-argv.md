---
"create-eth": patch
---

Foundry: `yarn generate` and "Create new keystore" in the deploy picker now let `cast wallet new` write the keystore directly, fixing compatibility with Foundry 1.8+ and stopping the new private key from being passed as a command-line argument (visible in the process list). New keystore names may only contain letters, numbers, `-` and `_`, and can't start with `-` (cast would read it as an option), so names with spaces or dots are no longer accepted; existing keystores are not affected. Reserved (`scaffold-eth-default`) and existing names are also refused, since older cast versions silently overwrite an existing keystore.
