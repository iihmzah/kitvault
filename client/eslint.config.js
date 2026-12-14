import js from '@eslint/js';
import globals from 'globals';
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  { ignores: ['dist/', 'playwright-report/', 'test-results/'] },
  js.configs.recommended,
  {
    files: ['src/**/*.{js,jsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { react: { version: '18.3' } },
    plugins: { react, 'react-hooks': reactHooks },
    rules: {
      ...react.configs.recommended.rules,
      ...react.configs['jsx-runtime'].rules,
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
      // XSS defence (spec §7.5): raw HTML injection is banned outright. React escapes all
      // text it renders; this rule makes sure nobody bypasses that.
      'react/no-danger': 'error',
      'react/prop-types': 'off',
    },
  },
  {
    files: ['e2e/**/*.js', 'e2e-prod/**/*.js', 'screenshots/**/*.js', 'playwright*.config.js', 'vite.config.js', 'eslint.config.js'],
    // e2e code also runs snippets inside the page (page.evaluate), hence browser globals too.
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node, ...globals.browser } },
  },
];
