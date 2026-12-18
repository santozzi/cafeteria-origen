import type { GraphqlContext } from '../contexto';

export const resolvers = {
  Query: {
    saludGraphql: () => 'ok',
    versionGraphql: () => '1.0.0',
    productos: () => [],
    producto: async (_parent: unknown, args: { id: string }, ctx: GraphqlContext) => {
      return ctx.loaders.productoPorId.load(String(args.id));
    },
    pedido: () => null,
    pedidos: () => [],
    resenas: () => [],
    reportePorOrigen: () => [],
    usuarios: () => [],
    yo: (_parent: unknown, _args: unknown, ctx: GraphqlContext) => ctx.usuario ?? null,
  },
  Pedido: {
    mesa: async (parent: { mesaId?: number | null }, _args: unknown, ctx: GraphqlContext) => {
      if (parent.mesaId === null || parent.mesaId === undefined) return null;
      return ctx.loaders.mesaPorId.load(String(parent.mesaId));
    },
  },
  Mesa: {
    pedidos: async (parent: { id: string | number }, _args: unknown, ctx: GraphqlContext) => {
      return ctx.loaders.pedidosPorMesaId.load(String(parent.id));
    },
  },
  Mutation: {
    login: () => {
      throw new Error('No implementado');
    },
    logout: () => true,
    crearPedido: () => {
      throw new Error('No implementado');
    },
    cambiarEstadoPedido: () => {
      throw new Error('No implementado');
    },
    crearResena: () => {
      throw new Error('No implementado');
    },
    cambiarRol: () => {
      throw new Error('No implementado');
    },
    probarConexion: () => true,
    resetear: () => true,
    sembrar: () => true,
  },
};

export default resolvers;