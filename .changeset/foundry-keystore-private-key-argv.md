---
"create-eth": patch
---

Foundry: `yarn generate` and "Create new keystore" in the deploy picker now let `cast wallet new` write the keystore directly, so the new private key is no longer passed as a command-line argument (visible in the process list). The keystore name is checked first: empty, reserved, path-like or existing names are refused, since `cast wallet new` would silently overwrite an existing keystore.
