import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'server.js', 'src/**/*', '*.ts', '*.js'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
