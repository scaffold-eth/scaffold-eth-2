---
"create-eth": patch
---

Pin `@scaffold-ui/*` and `burner-connector` to exact versions in `packages/nextjs/package.json` and `.yarnrc.yml` (`npmPreapprovedPackages`), so unapproved newer releases still go through Yarn's 7-day `npmMinimalAgeGate`.
