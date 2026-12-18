import DataLoader from 'dataloader';
import * as catalogoServiceModule from '../services/catalogo.service';
import * as pedidosServiceModule from '../services/pedidos.service';
import type { EstadoPedido } from './generated/types';

export type TipoProductoValor = 'EXPRESO' | 'FILTRADO' | 'PASTELERIA';

export interface VariedadRecord {
  nombre: string;
  descripcion: string;
}
import * as catalogoService from '../services/catalogo.service';

export interface ProductoRecord {
  id: string;
  tipo: TipoProductoValor;
  nombre: string;
  tamanio: string | null;
  gramosCafe: number | null;
  variedad: VariedadRecord | null;
  precio: number;
}

export interface MesaRecord {
  id: string;
  numero: number;
}

export interface PedidoRecord {
  id: string;
  mesaId: number | null;
  estado: EstadoPedido;
  total: number;
  creadoEn: string;
  items: Array<{
    productoId: string;
    cantidad: number;
    subtotal: number;
  }>;
}

export interface Loaders {
  productoPorId: DataLoader<string, ProductoRecord | null>;
  mesaPorId: DataLoader<string, MesaRecord | null>;
  pedidosPorMesaId: DataLoader<string, PedidoRecord[]>;
}

interface ServicioCatalogo {
  obtenerPorIds?: (ids: string[]) => Promise<unknown[]>;
  obtener?: (id: number | string) => Promise<unknown>;
  listar?: () => Promise<unknown[]>;
}

interface ServicioPedidos {
  listarPorMesas?: (mesaIds: number[]) => Promise<PedidoRecord[]>;
  listar?: (filtro?: { mesaId?: number; estado?: EstadoPedido }) => Promise<PedidoRecord[]>;
}

function resolverServicio<T>(mod: unknown, nombre: string): T {
  const obj = mod as Record<string, unknown> & { default?: T };
  if (obj[nombre] && typeof obj[nombre] === 'object') {
    return obj[nombre] as T;
  }
  if (obj.default && typeof obj.default === 'object') {
    return obj.default as T;
  }
  return mod as T;
}

function normalizarTipoProducto(rawTipo: unknown): TipoProductoValor {
  const upper = String(rawTipo ?? 'EXPRESO').toUpperCase();
  if (upper === 'FILTRADO' || upper === 'PASTELERIA' || upper === 'EXPRESO') {
    return upper;
  }
  return 'EXPRESO';
}

function normalizarProducto(raw: unknown): ProductoRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.id === undefined || r.id === null) return null;

  const variedadObj =
    r.variedad && typeof r.variedad === 'object'
      ? (r.variedad as Record<string, unknown>)
      : r.variedad
        ? { nombre: String(r.variedad), descripcion: '' }
        : null;

  const disponible =
    typeof obj.activo === 'boolean'
      ? obj.activo
      : typeof obj.disponible === 'boolean'
        ? obj.disponible
        : Boolean(obj.activo ?? obj.disponible);

  return {
    id: String(r.id),
    tipo: normalizarTipoProducto(r.tipo),
    nombre: String(r.nombre ?? ''),
    tamanio: r.tamanio === null || r.tamanio === undefined ? null : String(r.tamano ?? r.tamanio),
    gramosCafe:
      r.gramosCafe === null || r.gramosCafe === undefined
        ? r.gramos === null || r.gramos === undefined
          ? null
          : Number(r.gramos)
        : Number(r.gramosCafe),
    variedad: variedadObj
      ? {
          nombre: String(variedadObj.nombre ?? ''),
          descripcion: String(variedadObj.descripcion ?? ''),
        }
      : null,
    precio: Number(r.precio ?? 0),
  };
}

export function crearLoaders(): Loaders {
  const catalogo = resolverServicio<ServicioCatalogo>(catalogoServiceModule, 'catalogoService');
  const pedidos = resolverServicio<ServicioPedidos>(pedidosServiceModule, 'pedidosService');

  const productoPorId = new DataLoader<string, ProductoRecord | null>(async (ids) => {
    const uniqueIds = [...new Set(ids.map(String))];
    const mapa = new Map<string, ProductoRecord | null>();

    if (typeof catalogo.obtenerPorIds === 'function') {
      const filas = await catalogo.obtenerPorIds(uniqueIds);
      for (const f of filas) {
        const norm = normalizarProducto(f);
        if (norm) mapa.set(norm.id, norm);
      }
    } else if (typeof catalogo.obtener === 'function') {
      const resultados = await Promise.all(
        uniqueIds.map(async (id) => {
          const fila = await catalogo.obtener!(id);
          return normalizarProducto(fila);
        })
      );
      for (const norm of resultados) {
        if (norm) mapa.set(norm.id, norm);
      }
    } else if (typeof catalogo.listar === 'function') {
      const todas = await catalogo.listar();
      const buscados = new Set(uniqueIds);
      for (const f of todas) {
        const norm = normalizarProducto(f);
        if (norm && buscados.has(norm.id)) mapa.set(norm.id, norm);
      }
    }

    return ids.map((id) => mapa.get(String(id)) ?? null);
  });

  const mesaPorId = new DataLoader<string, MesaRecord | null>(async (ids) => {
    return ids.map((id) => ({
      id: String(id),
      numero: Number(id),
    }));
  });

  const pedidosPorMesaId = new DataLoader<string, PedidoRecord[]>(async (mesaIds) => {
    const nums = [...new Set(mesaIds.map((id) => Number(id)).filter((n) => Number.isFinite(n)))];
    const agrupados = new Map<string, PedidoRecord[]>();

    if (typeof pedidos.listarPorMesas === 'function') {
      const filas = await pedidos.listarPorMesas(nums);
      for (const p of filas) {
        if (p.mesaId !== null && p.mesaId !== undefined) {
          const clave = String(p.mesaId);
          const arr = agrupados.get(clave) ?? [];
          arr.push(p);
          agrupados.set(clave, arr);
        }
      }
    } else if (typeof pedidos.listar === 'function') {
      const todos = await pedidos.listar();
      for (const p of todos) {
        if (p.mesaId !== null && p.mesaId !== undefined) {
          const clave = String(p.mesaId);
          const arr = agrupados.get(clave) ?? [];
          arr.push(p);
          agrupados.set(clave, arr);
        }
      }
    }

    return mesaIds.map((id) => agrupados.get(String(id)) ?? []);
  });

  return { productoPorId, mesaPorId, pedidosPorMesaId };
}