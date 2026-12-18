import type { Resolvers } from '../generated/types';

export const sistemaResolvers: Resolvers = {
  Query: {
    saludGraphql: () => 'ok',
    versionGraphql: () => '1.0.0',
  },
};