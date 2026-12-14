import { stringify, withDefaults, deepMerge } from '../../../utils.js'

const defaultConfig = {
  devIndicators: false,
  typescript: {
    ignoreBuildErrors: '$$process.env.NEXT_PUBLIC_IGNORE_BUILD_ERROR === "true"$$',
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
}

const contents = ({ preContent, configOverrides, postConfigContent, finalNextConfigName }) => {
  // Merge the default config with any overrides
  const finalConfig = deepMerge(defaultConfig, configOverrides[0] || {});

  return `import type { NextConfig } from "next";
${preContent[0] || ''}

const nextConfig: NextConfig = ${stringify(finalConfig)};

const isIpfs = process.env.NEXT_PUBLIC_IPFS_BUILD === "true";

if (isIpfs) {
  nextConfig.output = "export";
  nextConfig.trailingSlash = true;
  nextConfig.images = {
    unoptimized: true,
  };
}

${postConfigContent[0] || ''}

export default ${finalNextConfigName[0]};`
}

export default withDefaults(contents, {
  preContent: "",
  configOverrides: {},
  postConfigContent: "",
  finalNextConfigName: "nextConfig",
})
