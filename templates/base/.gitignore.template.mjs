import { withDefaults } from "../utils.js";

const contents = ({ postContent }) =>
`# dependencies
node_modules

# yarn
.yarn/*
!.yarn/patches
!.yarn/plugins
!.yarn/releases
!.yarn/sdks
!.yarn/versions

# eslint
.eslintcache

# misc
.DS_Store

# IDE
.vscode
.idea

# cli
dist

# vercel: \`yarn vercel\` links the repo root, and the Vercel CLI appends \`.env*\` on the first link unless this exact line exists.
# \`.env*\` ignores env files at any depth, including ones Next.js lets you commit like \`.env.production\`; add a \`!\` line to commit one.
.vercel
.env*
!.env.example
${postContent[0] || ''}`;

export default withDefaults(contents, {
  postContent: ''
})
