import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    dedupe: ['graphql'],
  },
  test: {
    server: {
      deps: {
        inline: [/^@apollo\//, /^@graphql-tools\//, /^graphql(\/|$)/],
      },
    },
  },
});