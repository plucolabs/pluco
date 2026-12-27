import next from "eslint-config-next";

const config = [
  ...next,
  { ignores: ["contracts/**", "out/**", ".next/**"] },
];

export default config;
