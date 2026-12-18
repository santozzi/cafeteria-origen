import type { CodegenConfig } from '@graphql-codegen/cli';

const config: CodegenConfig = {
  overwrite: true,
  schema: 'src/graphql/schema.graphql',
  generates: {
    'src/graphql/generated/types.ts': {
      plugins: ['typescript', 'typescript-resolvers'],
      config: {
        contextType: '../contexto#GraphqlContext',
        useIndexSignature: true,
        strictScalars: true,
        scalars: {
          ID: 'string',
          String: 'string',
          Boolean: 'boolean',
          Int: 'number',
        },
        mappers: {
          Producto: '../loaders#ProductoRecord',
          Mesa: '../loaders#MesaRecord',
        },
      },
    },
  },
};

export default config;