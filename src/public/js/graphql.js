const ENDPOINT_GRAPHQL = '/graphql';
const CODIGO_DEFECTO = 'INTERNAL_SERVER_ERROR';

export class GraphQLError extends Error {
  constructor(message, code = CODIGO_DEFECTO, errors = []) {
    super(message);
    this.name = 'GraphQLError';
    this.code = code;
    this.errors = errors;
  }
}

function construirPayload(operacion, variables, operationName) {
  const payload = { query: operacion, variables };
  if (operationName) {
    payload.operationName = operationName;
  }
  return JSON.stringify(payload);
}

async function enviarPeticionGraphQL(body) {
  try {
    return await fetch(ENDPOINT_GRAPHQL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body,
    });
  } catch {
    throw new GraphQLError('Error de red', 'NETWORK_ERROR');
  }
}

async function leerJsonSeguro(respuesta) {
  try {
    return await respuesta.json();
  } catch {
    throw new GraphQLError('JSON inválido', CODIGO_DEFECTO);
  }
}

function extraerErrorGraphQL(cuerpo) {
  if (!Array.isArray(cuerpo?.errors) || cuerpo.errors.length === 0) {
    return null;
  }
  const primero = cuerpo.errors[0];
  return new GraphQLError(
    primero?.message || 'Error GraphQL',
    primero?.extensions?.code || CODIGO_DEFECTO,
    cuerpo.errors
  );
}

export async function consultar(operacion, variables = {}, operationName) {
  const body = construirPayload(operacion, variables, operationName);
  const respuesta = await enviarPeticionGraphQL(body);
  const cuerpo = await leerJsonSeguro(respuesta);

  const errorGraphQL = extraerErrorGraphQL(cuerpo);
  if (errorGraphQL) {
    throw errorGraphQL;
  }

  if (!respuesta.ok) {
    throw new GraphQLError('Error HTTP', CODIGO_DEFECTO);
  }

  return cuerpo.data;
}
