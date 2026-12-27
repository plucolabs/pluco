import next from "eslint-config-next";

const config = [
  ...next,
  { ignores: ["contracts/**", "out/**", ".next/**", ".open-next/**"] },
];

export default config;
