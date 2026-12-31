import next from "eslint-config-next";

const config = [
  ...next,
  { ignores: ["contracts/**", "out/**", ".next/**", ".open-next/**", ".wrangler/**"] },
];

export default config;
