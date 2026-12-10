'use strict';

module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/tests/**/*.test.js'],
  globalSetup: '<rootDir>/tests/globalSetup.js',
  // All test files share one real test database, so they must run one at a time.
  maxWorkers: 1,
  testTimeout: 30000,
};
