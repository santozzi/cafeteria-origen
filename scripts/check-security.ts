import fs from 'fs';
import path from 'path';

const RAIZ = path.join(__dirname, '..');

interface Control {
  id: string;
  categoria: string;
  titulo: string;
  detalle: string;
  tipo: 'ausente' | 'presente';
  archivos: string[];
  patron: RegExp;
  excepcion?: RegExp;
  critico: boolean;
}

interface Hallazgo {
  archivo: string;
  linea: number;
  frase: string;
}

interface Resultado {
  ok: boolean;
  resumen: string;
  ejemplos: string[];
}

function enmascararComentarios(texto: string): string {
  let salida = texto.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  salida = salida.replace(/(?<![:'"\w\/])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '));
  return salida;
}

function listarArchivos(rel: string): string[] {
  const absoluto = path.join(RAIZ, rel);
  if (!fs.existsSync(absoluto)) return [];
  if (fs.statSync(absoluto).isFile()) return [absoluto];

  const salida: string[] = [];
  (function recorrer(dir: string) {
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const completo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === 'node_modules') continue;
        recorrer(completo);
      } else if (/\.(ts|js|html|sql|yml|yaml|graphql)$/.test(entrada.name)) {
        salida.push(completo);
      }
    }
  })(absoluto);
  return salida;
}

function buscarEnArchivo(rutaAbsoluta: string, patron: RegExp): Hallazgo | null {
  const texto = enmascararComentarios(fs.readFileSync(rutaAbsoluta, 'utf8'));
  const m = patron.exec(texto);
  if (!m) return null;
  const linea = texto.slice(0, m.index).split(/\r?\n/).length;
  return {
    archivo: path.relative(RAIZ, rutaAbsoluta),
    linea,
    frase: m[0].replace(/\s+/g, ' ').trim().slice(0, 90),
  };
}

const CONTROLES: Control[] = [
  {
    id: 'SQLI-01',
    categoria: 'Inyección SQL',
    titulo: 'Ninguna consulta SQL interpola la entrada del usuario',
    detalle:
      'No debe aparecer SQL con ${...} dentro. Usar consultas parametrizadas ($1, $2, ...) y valores por separado.',
    tipo: 'ausente',
    archivos: ['src/services', 'src/graphql'],
    patron:
      /`[^`]*(?:\bSELECT|\bINSERT|\bUPDATE|\bDELETE|\bFROM|\bWHERE|\bVALUES|\bSET|\bAND|\bOR|\bLIKE|\bORDER BY|\bGROUP BY|\bLIMIT)[^`]*?(?<!\$)\$\{(?![^}]*\.join\()/i,
    critico: true,
  },
  {
    id: 'SQLI-02',
    categoria: 'Inyección SQL',
    titulo: 'La capa de servicios usa consultas parametrizadas',
    detalle: 'Deben existir consultas con marcadores posicionales ($1, $2, ...) en src/services.',
    tipo: 'presente',
    archivos: ['src/services'],
    patron: /\$\d/,
    critico: true,
  },
  {
    id: 'SQLI-03',
    categoria: 'Inyección SQL',
    titulo: 'La base de datos no acepta conexiones sin contraseña',
    detalle: 'En docker-compose.yml no debe estar POSTGRES_HOST_AUTH_METHOD: trust.',
    tipo: 'ausente',
    archivos: ['docker-compose.yml'],
    patron: /POSTGRES_HOST_AUTH_METHOD\s*:\s*trust/i,
    critico: true,
  },
  {
    id: 'SQLI-04',
    categoria: 'Inyección SQL',
    titulo: 'El puerto de la base de datos no está publicado al host',
    detalle: 'La base sólo debe ser accesible desde la red interna de Docker.',
    tipo: 'ausente',
    archivos: ['docker-compose.yml'],
    patron: /["']?\d{2,5}:5432["']?/,
    critico: true,
  },
  {
    id: 'SQLI-05',
    categoria: 'Inyección SQL',
    titulo: 'La aplicación no se conecta con el superusuario',
    detalle: 'DB_USER no debe ser "postgres". Usar origen_app.',
    tipo: 'ausente',
    archivos: ['docker-compose.yml', 'src/config.ts'],
    patron: /DB_USER\s*[:=]\s*["']?postgres\b/i,
    critico: true,
  },
  {
    id: 'XSS-01',
    categoria: 'XSS',
    titulo: 'El cliente no inyecta datos con innerHTML',
    detalle: 'Usar textContent / document.createElement en lugar de innerHTML.',
    tipo: 'ausente',
    archivos: ['src/public/js'],
    patron: /\binnerHTML\b/,
    excepcion: /DOMPurify/i,
    critico: true,
  },
  {
    id: 'XSS-02',
    categoria: 'XSS',
    titulo: 'Los mensajes de error del servidor no reflejan la entrada',
    detalle: 'Usar mensajes genéricos sin interpolar entrada del cliente.',
    tipo: 'ausente',
    archivos: ['src/middleware', 'src/imagenes.ts', 'src/graphql'],
    patron: /error\s*:\s*`[^`]*\$\{/,
    critico: true,
  },
  {
    id: 'XSS-03',
    categoria: 'XSS',
    titulo: 'Hay una Content Security Policy configurada',
    detalle: 'Configurar helmet con contentSecurityPolicy en src/app.ts.',
    tipo: 'presente',
    archivos: ['src/app.ts'],
    patron: /contentSecurityPolicy/i,
    critico: true,
  },
  {
    id: 'XSS-04',
    categoria: 'XSS',
    titulo: 'El contenido enviado por el usuario se acota en el servidor',
    detalle: 'Limitar longitud y formato de reseñas en el servidor.',
    tipo: 'presente',
    archivos: ['src/services/comentarios.service.ts', 'src/graphql/seguridad.ts'],
    patron: /longitud|maxlength|\.length|trim\s*\(|sanitiz|escap/i,
    critico: false,
  },
  {
    id: 'CSRF-01',
    categoria: 'CSRF',
    titulo: 'Existe un token anti-CSRF',
    detalle: 'Generar y validar token anti-CSRF para la ruta REST de subida de imágenes.',
    tipo: 'presente',
    archivos: ['src'],
    patron: /csrf/i,
    critico: true,
  },
  {
    id: 'CSRF-02',
    categoria: 'CSRF',
    titulo: 'La cookie de sesión usa SameSite',
    detalle: 'Configurar sameSite en la cookie de sesión y csrf.',
    tipo: 'presente',
    archivos: ['src/middleware/sesion.ts', 'src/app.ts'],
    patron: /sameSite/i,
    critico: true,
  },
  {
    id: 'CSRF-03',
    categoria: 'CSRF',
    titulo: 'Se verifica el origen de las peticiones que cambian estado',
    detalle: 'Comprobar Origin o Referer en peticiones mutables.',
    tipo: 'presente',
    archivos: ['src'],
    patron: /['"]origin['"]|headers\.origin|referer/i,
    critico: false,
  },
  {
    id: 'CSRF-04',
    categoria: 'CSRF',
    titulo: 'GraphQL solo acepta POST y las mutaciones no van por GET',
    detalle: 'Rechazar métodos distintos a POST en /graphql y usar router.post en /api/admin/imagenes.',
    tipo: 'presente',
    archivos: ['src/app.ts', 'src/imagenes.ts'],
    patron: /req\.method\s*!==\s*['"]POST['"]|router\.post\(/,
    critico: true,
  },
  {
    id: 'VAL-01',
    categoria: 'Validación de entrada',
    titulo: 'Los ids se validan como enteros positivos',
    detalle: 'Validar IDs en src/validacion.ts y src/graphql/seguridad.ts.',
    tipo: 'presente',
    archivos: ['src/validacion.ts', 'src/graphql/seguridad.ts'],
    patron: /Number\.isInteger|parseInt|Number\s*\(|esquemaIdNumerico/,
    critico: true,
  },
  {
    id: 'VAL-02',
    categoria: 'Validación de entrada',
    titulo: 'Se validan tipo, longitud y rango de las entradas',
    detalle: 'Validar entradas en servidor con src/validacion.ts y zod en src/graphql/seguridad.ts.',
    tipo: 'presente',
    archivos: ['src'],
    patron: /validac|validar|sanitiz/i,
    critico: true,
  },
  {
    id: 'VAL-03',
    categoria: 'Validación de entrada',
    titulo: 'Se usan listas blancas de valores permitidos',
    detalle: 'Definir listas blancas para tipos, orígenes, estados y roles.',
    tipo: 'presente',
    archivos: ['src'],
    patron: /whitelist|lista blanca|permitidos|valoresValidos|ALLOWED|ENUM/i,
    critico: true,
  },
  {
    id: 'VAL-04',
    categoria: 'Validación de entrada',
    titulo: 'La carga de imágenes valida extensión y tipo MIME real',
    detalle: 'Validar extensión y bytes mágicos en src/imagenes.ts.',
    tipo: 'presente',
    archivos: ['src/imagenes.ts'],
    patron: /extname|mime|extension|extensiones/i,
    critico: true,
  },
  {
    id: 'VAL-05',
    categoria: 'Validación de entrada',
    titulo: 'La carga de imágenes limita el tamaño',
    detalle: 'Verificar el tamaño del archivo antes de escribirlo en disco en src/imagenes.ts.',
    tipo: 'presente',
    archivos: ['src/imagenes.ts'],
    patron: /statSync|\.size\s*[<>=]|\.length\s*[<>]|MAX_SIZE|TAMANO_MAX|SIZE_MAX|LIMITE_SIZE/i,
    critico: true,
  },
  {
    id: 'VAL-06',
    categoria: 'Validación de entrada',
    titulo: 'No se filtran stack traces al cliente',
    detalle: 'Responder con mensajes genéricos y desactivar stack traces en Express y Apollo.',
    tipo: 'ausente',
    archivos: ['src/middleware/errores.ts', 'src/app.ts', 'src/graphql/seguridad.ts'],
    patron: /stack\s*:\s*(err|error)\.stack/,
    critico: true,
  },
  {
    id: 'AUTH-01',
    categoria: 'Autenticación y sesiones',
    titulo: 'Las contraseñas se hashean con bcrypt y salt',
    detalle: 'Usar bcryptjs para hashear y comparar contraseñas.',
    tipo: 'presente',
    archivos: ['src'],
    patron: /from\s+['"]bcryptjs['"]|require\(['"]bcryptjs['"]\)|bcrypt\./,
    critico: true,
  },
  {
    id: 'AUTH-02',
    categoria: 'Autenticación y sesiones',
    titulo: 'La carga inicial de usuarios hashea las contraseñas',
    detalle: 'Hashear con bcrypt.hash en src/inicializar.ts.',
    tipo: 'presente',
    archivos: ['src/inicializar.ts'],
    patron: /bcrypt\.hash|hashSync|hashPassword/i,
    critico: true,
  },
  {
    id: 'AUTH-03',
    categoria: 'Autenticación y sesiones',
    titulo: 'El login compara la contraseña con bcrypt',
    detalle: 'Usar bcrypt.compare en src/services/usuarios.service.ts.',
    tipo: 'presente',
    archivos: ['src/services/usuarios.service.ts'],
    patron: /compare\s*\(/,
    critico: true,
  },
  {
    id: 'AUTH-04',
    categoria: 'Autenticación y sesiones',
    titulo: 'Hay protección contra fuerza bruta en login GraphQL',
    detalle: 'Aplicar rate limiting contando intentos reales (incluidos alias) en src/app.ts.',
    tipo: 'presente',
    archivos: ['src/app.ts'],
    patron: /crearLimitadorLogin|contarIntentosLogin|express-rate-limit|rateLimit|rate_limit/i,
    critico: true,
  },
  {
    id: 'AUTH-05',
    categoria: 'Autenticación y sesiones',
    titulo: 'La cookie de sesión es HttpOnly',
    detalle: 'Configurar httpOnly: true en src/middleware/sesion.ts.',
    tipo: 'presente',
    archivos: ['src/middleware/sesion.ts'],
    patron: /httpOnly/i,
    critico: true,
  },
  {
    id: 'AUTH-06',
    categoria: 'Autenticación y sesiones',
    titulo: 'La cookie de sesión es Secure y SameSite',
    detalle: 'Configurar secure y sameSite en src/middleware/sesion.ts.',
    tipo: 'presente',
    archivos: ['src/middleware/sesion.ts'],
    patron: /secure\s*:/i,
    critico: true,
  },
  {
    id: 'AUTH-07',
    categoria: 'Autenticación y sesiones',
    titulo: 'El identificador de sesión no es un contador',
    detalle: 'No usar ids incrementales en src/middleware/sesion.ts.',
    tipo: 'ausente',
    archivos: ['src/middleware/sesion.ts'],
    patron: /sesion_\$\{|contadorSesiones|session_\$\{/,
    critico: true,
  },
  {
    id: 'AUTH-08',
    categoria: 'Autenticación y sesiones',
    titulo: 'El identificador de sesión es aleatorio',
    detalle: 'Generar el id con crypto.randomUUID() o crypto.randomBytes().',
    tipo: 'presente',
    archivos: ['src/middleware/sesion.ts'],
    patron: /randomUUID|randomBytes/i,
    critico: true,
  },
  {
    id: 'AUTH-09',
    categoria: 'Autenticación y sesiones',
    titulo: 'Las sesiones tienen fecha de vencimiento',
    detalle: 'Definir TTL en src/middleware/sesion.ts.',
    tipo: 'ausente',
    archivos: ['src/middleware/sesion.ts'],
    patron: /expiraEn\s*[:=]\s*null/i,
    critico: true,
  },
  {
    id: 'AUTH-10',
    categoria: 'Autenticación y sesiones',
    titulo: 'La expiración de la sesión está calculada',
    detalle: 'Calcular el vencimiento y rechazar sesiones vencidas.',
    tipo: 'presente',
    archivos: ['src/middleware/sesion.ts'],
    patron: /Date\.now\(\)\s*\+|TTL|TIEMPO_SESION|MAX_VIDA|maxAge/i,
    critico: true,
  },
  {
    id: 'AUTH-11',
    categoria: 'Autenticación y sesiones',
    titulo: 'El logout invalida la sesión en el servidor',
    detalle: 'Llamar destruirSesion() desde la mutación logout en src/graphql.',
    tipo: 'presente',
    archivos: ['src/graphql', 'src/middleware/sesion.ts'],
    patron: /destruirSesion\s*\(|borrarSesion\s*\(|eliminarSesion\s*\(|sesiones\.delete\s*\(/,
    critico: true,
  },
  {
    id: 'AUTH-12',
    categoria: 'Autenticación y sesiones',
    titulo: 'Los mensajes de login son genéricos',
    detalle: 'No distinguir entre usuario inexistente y contraseña incorrecta.',
    tipo: 'ausente',
    archivos: ['src/graphql', 'src/services/usuarios.service.ts'],
    patron: /no existe en el sistema|La contraseña es incorrecta|contraseña incorrecta/i,
    critico: true,
  },
  {
    id: 'AUTH-13',
    categoria: 'Autenticación y sesiones',
    titulo: 'No hay credenciales triviales de fábrica',
    detalle: 'Leer contraseñas iniciales desde variables de entorno o generarlas aleatoriamente.',
    tipo: 'ausente',
    archivos: ['src/inicializar.ts', 'src/config.ts'],
    patron: /password\s*:\s*['"](admin|cliente|barista|mozo|password|123456)['"]/i,
    critico: false,
  },
  {
    id: 'AUTH-14',
    categoria: 'Autenticación y sesiones',
    titulo: 'Las operaciones de administración exigen rol admin',
    detalle: 'Aplicar requiereRol("admin") o exigirRol(..., ["ADMIN"]).',
    tipo: 'presente',
    archivos: ['src/imagenes.ts', 'src/graphql/autorizacion.ts', 'src/graphql/seguridad.ts'],
    patron: /requiereRol\s*\(|exigirRol\s*\(/,
    critico: true,
  },
  {
    id: 'AUTH-15',
    categoria: 'Autenticación y sesiones',
    titulo: 'El rol de un usuario no se acepta sin verificar',
    detalle: 'Validar el rol del usuario autenticado y la lista blanca de roles.',
    tipo: 'presente',
    archivos: ['src/graphql/autorizacion.ts', 'src/graphql/seguridad.ts', 'src/services/usuarios.service.ts'],
    patron: /exigirRol\s*\(|aRolGraphQL|ROLES_PERMITIDOS/,
    critico: false,
  },
  {
    id: 'CMD-01',
    categoria: 'Inyección de comandos',
    titulo: 'No se ejecutan comandos con la entrada del usuario',
    detalle: 'No usar child_process.exec() ni shell: true en src.',
    tipo: 'ausente',
    archivos: ['src'],
    patron: /\bexec\s*\(|shell\s*:\s*true/,
    critico: true,
  },
  {
    id: 'CMD-02',
    categoria: 'Inyección de comandos',
    titulo: 'No existe superficie de ejecución de comandos ni probar-conexion',
    detalle: 'Eliminar child_process, spawn, execFile y la ruta probar-conexion.',
    tipo: 'ausente',
    archivos: ['src/app.ts', 'src/graphql', 'src/imagenes.ts', 'src/services'],
    patron: /child_process|\bspawn\s*\(|\bexecFile\s*\(|probar-conexion/,
    critico: true,
  },
  {
    id: 'CMD-03',
    categoria: 'Inyección de comandos',
    titulo: 'Validación de host por lista blanca disponible',
    detalle: 'Mantener validarHostPermitido en src/graphql/seguridad.ts.',
    tipo: 'presente',
    archivos: ['src/graphql/seguridad.ts'],
    patron: /validarHostPermitido|whitelist|lista blanca|permitidos/i,
    critico: true,
  },
  {
    id: 'CFG-01',
    categoria: 'Configuración',
    titulo: 'Se usan cabeceras de seguridad (helmet)',
    detalle: 'Configurar helmet en src/app.ts.',
    tipo: 'presente',
    archivos: ['src/app.ts'],
    patron: /helmet/i,
    critico: true,
  },
  {
    id: 'CFG-02',
    categoria: 'Configuración',
    titulo: 'No hay secretos escritos en el código',
    detalle: 'Leer secretos y credenciales desde process.env.',
    tipo: 'ausente',
    archivos: ['src/config.ts'],
    patron: /sessionSecret\s*:\s*['"]|\|\|\s*['"](postgres|origen123)['"]/,
    critico: true,
  },
  {
    id: 'CFG-03',
    categoria: 'Configuración',
    titulo: 'El endpoint /api/_diagnostico no existe en el backend',
    detalle: 'Mantener eliminado /api/_diagnostico de src/app.ts y src/graphql.',
    tipo: 'ausente',
    archivos: ['src/app.ts', 'src/graphql'],
    patron: /_diagnostico/,
    critico: true,
  },
  {
    id: 'CFG-04',
    categoria: 'Configuración',
    titulo: 'No se expone process.env en respuestas JSON',
    detalle: 'No devolver process.env serializado en el código.',
    tipo: 'ausente',
    archivos: ['src'],
    patron: /res\.json\(\s*process\.env|JSON\.stringify\(\s*process\.env/,
    critico: true,
  },
  {
    id: 'CFG-05',
    categoria: 'Configuración',
    titulo: 'El contenedor no corre como root',
    detalle: 'Usar directiva USER en Dockerfile.',
    tipo: 'presente',
    archivos: ['Dockerfile'],
    patron: /^\s*USER\s+\w+/m,
    critico: false,
  },
  {
    id: 'GQL-01',
    categoria: 'Seguridad GraphQL',
    titulo: 'Introspección desactivada en producción',
    detalle: 'Configurar introspection: !esProduccion en ApolloServer.',
    tipo: 'presente',
    archivos: ['src/app.ts'],
    patron: /introspection\s*:\s*!esProduccion/,
    critico: true,
  },
  {
    id: 'GQL-02',
    categoria: 'Seguridad GraphQL',
    titulo: 'csrfPrevention habilitado en ApolloServer',
    detalle: 'Configurar csrfPrevention: true en src/app.ts.',
    tipo: 'presente',
    archivos: ['src/app.ts'],
    patron: /csrfPrevention\s*:\s*true/,
    critico: true,
  },
  {
    id: 'GQL-03',
    categoria: 'Seguridad GraphQL',
    titulo: 'Batching HTTP deshabilitado',
    detalle: 'Configurar allowBatchedHttpRequests: false y usar rechazarBatching en src/app.ts.',
    tipo: 'presente',
    archivos: ['src/app.ts'],
    patron: /allowBatchedHttpRequests\s*:\s*false/,
    critico: true,
  },
  {
    id: 'GQL-04',
    categoria: 'Seguridad GraphQL',
    titulo: 'Límites de profundidad, alias y complejidad definidos',
    detalle: 'Implementar limitarProfundidad, limitarAlias y limitarComplejidad en src/graphql/seguridad.ts.',
    tipo: 'presente',
    archivos: ['src/graphql/seguridad.ts'],
    patron: /limitarProfundidad[\s\S]*limitarAlias[\s\S]*limitarComplejidad/,
    critico: true,
  },
  {
    id: 'GQL-05',
    categoria: 'Seguridad GraphQL',
    titulo: 'Stack traces deshabilitados en respuestas GraphQL',
    detalle: 'Configurar includeStacktraceInErrorResponses: false en ApolloServer.',
    tipo: 'presente',
    archivos: ['src/app.ts'],
    patron: /includeStacktraceInErrorResponses\s*:\s*false/,
    critico: true,
  },
  {
    id: 'GQL-06',
    categoria: 'Seguridad GraphQL',
    titulo: 'Autorización por campo lista para Pedido.mesa y Mesa.pedidos',
    detalle: 'Exportar exigirAccesoPedidoMesa y exigirAccesoMesaPedidos en src/graphql/autorizacion.ts.',
    tipo: 'presente',
    archivos: ['src/graphql/autorizacion.ts'],
    patron: /exigirAccesoPedidoMesa[\s\S]*exigirAccesoMesaPedidos/,
    critico: true,
  },
  {
    id: 'GQL-07',
    categoria: 'Seguridad GraphQL',
    titulo: 'app.ts no monta rutas REST heredadas',
    detalle: 'No importar ./routes/ desde src/app.ts.',
    tipo: 'ausente',
    archivos: ['src/app.ts'],
    patron: /from\s+['"]\.\/routes\//,
    critico: true,
  },
  {
    id: 'GQL-08',
    categoria: 'Seguridad GraphQL',
    titulo: 'El esquema no expone queries de prueba (saludGraphql/versionGraphql)',
    detalle: 'Quitar saludGraphql y versionGraphql de src/graphql/schema.graphql al cerrar la migración.',
    tipo: 'ausente',
    archivos: ['src/graphql/schema.graphql'],
    patron: /saludGraphql|versionGraphql/,
    critico: false,
  },
];

function evaluar(control: Control): Resultado {
  const archivos = control.archivos.flatMap(listarArchivos);
  const hallazgos: Hallazgo[] = [];

  if (archivos.length === 0) {
    return {
      ok: false,
      resumen: `no se encontró ${control.archivos.join(', ')} para revisar`,
      ejemplos: [],
    };
  }

  for (const absoluto of archivos) {
    if (control.excepcion) {
      const textoCompleto = fs.readFileSync(absoluto, 'utf8');
      if (control.excepcion.test(textoCompleto)) continue;
    }
    const hallazgo = buscarEnArchivo(absoluto, control.patron);
    if (hallazgo) hallazgos.push(hallazgo);
  }

  if (control.tipo === 'ausente') {
    return {
      ok: hallazgos.length === 0,
      resumen: hallazgos.length
        ? 'se encontró en ' + hallazgos.map((h) => `${h.archivo}:${h.linea}`).join(', ')
        : '',
      ejemplos: hallazgos.slice(0, 3).map((h) => `${h.archivo}:${h.linea}  ${h.frase}`),
    };
  }

  return {
    ok: hallazgos.length > 0,
    resumen: hallazgos.length
      ? 'implementado en ' + hallazgos.map((h) => `${h.archivo}:${h.linea}`).join(', ')
      : 'no se encontró la implementación',
    ejemplos: [],
  };
}

function color(texto: string, codigo: string): string {
  return process.stdout.isTTY ? `\x1b[${codigo}m${texto}\x1b[0m` : texto;
}

function imprimir(): void {
  console.log('');
  console.log(color('  CHECKLIST DE SEGURIDAD — CAFETERÍA ORIGEN (GraphQL)', '1;33'));
  console.log(color('  ────────────────────────────────────────────────────────────', '33'));
  console.log('');

  const categorias: string[] = [];
  for (const control of CONTROLES) {
    if (!categorias.includes(control.categoria)) categorias.push(control.categoria);
  }

  let criticosFallados = 0;
  let criticosTotales = 0;
  let avisos = 0;

  for (const categoria of categorias) {
    console.log(color(`  ${categoria.toUpperCase()}`, '1'));

    for (const control of CONTROLES.filter((c) => c.categoria === categoria)) {
      const r = evaluar(control);
      const icono = r.ok ? color('✔', '32') : control.critico ? color('✘', '31') : color('○', '33');

      if (control.critico) {
        criticosTotales += 1;
        if (!r.ok) criticosFallados += 1;
      } else if (!r.ok) {
        avisos += 1;
      }

      console.log(`    ${icono} ${control.id.padEnd(9)} ${control.titulo}`);

      if (!r.ok) {
        console.log(color(`               → ${r.resumen || control.detalle}`, '90'));
        r.ejemplos.forEach((e) => console.log(color(`                 ${e}`, '90')));
        console.log(color(`               Qué hacer: ${control.detalle}`, '90'));
      }
    }
    console.log('');
  }

  const aprobados = criticosTotales - criticosFallados;
  console.log(color('  ────────────────────────────────────────────────────────────', '33'));

  if (criticosFallados === 0) {
    console.log(color(`  ✔ Todos los controles críticos están cubiertos (${aprobados}/${criticosTotales}).`, '32'));
  } else {
    console.log(
      color(`  ✘ Faltan ${criticosFallados} control(es) crítico(s): ${aprobados}/${criticosTotales}.`, '31'),
    );
  }
  if (avisos > 0) {
    console.log(color(`  ○ ${avisos} control(es) recomendado(s) pendientes.`, '33'));
  }
  console.log('');

  if (criticosFallados > 0) process.exitCode = 1;
}

imprimir();