import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

// typescript-eslint's flat-config helper remains required to flatten its strict config.
// eslint-disable-next-line @typescript-eslint/no-deprecated
export default tseslint.config(
  {
    ignores: ["dist/", "coverage/"]
  },
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        allowDefaultProject: ["eslint.config.js"],
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    }
  }
);
