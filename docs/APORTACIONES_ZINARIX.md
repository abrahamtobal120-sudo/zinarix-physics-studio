# Aportaciones originales de Zinarix

Zinarix Physics Studio parte de dos proyectos de código abierto con licencia MIT y añade una aplicación completa a su alrededor. Este documento separa con precisión **qué procede de cada proyecto** y **qué es trabajo original de Zinarix**.

## Código de terceros reutilizado

| Origen | Licencia | Qué se reutiliza | Dónde |
|---|---|---|---|
| Trinity (Jamie Portsmouth, 2020) | MIT | Solver Navier–Stokes en GPU, renderizador volumétrico, sistema de programas GLSL, 21 escenas originales («Biblioteca Trinity») y sus dependencias (jQuery, jQuery UI, CodeMirror 5, three.js r79, dat.GUI) | `src/engines/trinity/` (archivos sin modificar salvo la nueva página `embed.html`) |
| Fable5PhysicsSandbox (l2icks0r!, 2026) | MIT | Detección de colisiones SAT, recorte de variedades de contacto, colisión esfera–convexo, solver de impulsos secuenciales, sueño de cuerpos, cuaterniones | Base de `src/js/physics/rigid.js` |
| three.js, CodeMirror, Electron | MIT | Renderizado del visor, editor de código, aplicación de escritorio | `node_modules` |

No se reutilizan los renderizadores (software, WebGL, WebGPU), la cámara, la interfaz ni el motor WebAssembly de Fable5PhysicsSandbox; tampoco la interfaz (dat.GUI, editor) de Trinity, que queda oculta.

## Aportaciones originales

### Motores físicos
1. **Fluido lagrangiano PBF/SPH** (`fluid.js`): implementación nueva en unidades SI con viscosidad física por laplaciano (no solo XSPH), relajación adimensional calculada automáticamente, búsqueda de vecinos por ordenación en cubetas y **acoplamiento bidireccional con cuerpos rígidos** por intercambio de impulso (flotación y arrastre de objetos).
2. **Estructuras destructibles XPBD** (`structure.js`): celosías con rigidez axial real `EA/L`, fuerzas internas a partir de λ, **rotura por tracción, aplastamiento y pandeo de Euler**, materiales de ingeniería, cargas móviles que caen al perder el apoyo y generador de puentes Warren.
3. **Mecánica celeste N-cuerpos** (`nbody.js`): conversión de elementos keplerianos J2000 a vectores de estado, integrador simpléctico de Yoshida de 4.º orden, marco baricéntrico, fusiones inelásticas y medida de períodos.
4. **Ampliación del motor rígido de Fable5**: gravedad vectorial en caliente, tamaño/densidad/fricción/restitución por cuerpo, combinación de materiales, cuerpos estáticos, medio viscoso (Stokes + cuadrático + Arquímedes), celda de rejilla adaptativa, impulsos externos, estadísticas de energía y momento, módulo ES probado sin DOM.

### Programas GLSL originales para el solver GPU
5. **Fuego y humo**: quemador con perfil de Poiseuille, llama piloto, combustión de un paso con temperatura de ignición, liberación de calor, hollín, enfriamiento, viento lateral y obstáculo.
6. **Tornado**: cámara de vórtice tipo Ward cerrada (pared virtual por Dirichlet), álabes con circulación y componente radial, extracción superior con deflector, forzamiento de mesociclón, humo trazador central y levantamiento de polvo con umbral.
7. **Túnel de viento**: sección de ensayo con paredes de deslizamiento libre, turbulencia de entrada, peine de humo, y modelos SDF de esfera, cilindro, **perfil NACA 0012 con ángulo de ataque** y **cuerpo de Ahmed** con trasera de 25°.
8. **Limitador CFL y saneamiento de NaN** en la inyección para estabilidad.

### Análisis científico en tiempo real
9. **Lectura de campos de la GPU** (`readPixels` del plano medio de velocidad, presión, temperatura y medio) con el búfer de ping-pong correcto.
10. Métricas derivadas: perfil de temperatura y velocidad en el eje del fuego, altura de la pluma; perfil `v_θ(r)` con ajuste de Rankine, radio del núcleo, déficit de presión ciclostrófico y relación de remolino; circulación y `C_l` por Kutta–Joukowski, número de Strouhal por cruces por cero, déficit y semiancho de estela.
11. **Gráficas científicas** propias (Canvas 2D) con curvas teóricas superpuestas: Ritter, Martin & Moyce, energía, Kepler (T² vs a³), perihelio/afelio, parábolas, rebotes `h0·e^{2n}`, límite de rotura.

### Experimentos originales
12. Rotura de una presa · Colapso de un puente · Tornado · Sistema solar interactivo · Simulador de gravedad lunar (Tierra vs. otro cuerpo, lado a lado, con martillo y pluma, tiro, rebote y péndulo RK4) · Túnel de viento experimental · Fuego y humo · Editor de escenarios (torre, muro, pirámide, dominó, plano inclinado, bola de demolición).

### Aplicación
13. Interfaz completamente original en español (paleta negro/grafito/blanco/azul eléctrico), logotipo original, menús, explorador de escena, panel de propiedades declarativo, panel de gravedad vectorial, selección por clic con gizmo de traslación.
14. Cámara libre 3D (órbita, desplazamiento, vuelo con botón derecho + WASD/QE) también en el motor volumétrico.
15. **Detección automática del hardware** (GPU, extensiones float, CPU con microprueba real, memoria) con niveles bajo/medio/alto/ultra limitados por la clase de GPU.
16. **Editor de programación** integrado: Zinarix Script (JavaScript con API `zx`) y edición/compilación de los seis programas GLSL del solver con informe de errores.
17. Cámara lenta y escala temporal continua, paso a paso, grabación de vídeo WebM, captura PNG, exportación CSV/JSON con metadatos, proyectos `.zinarix` con recientes, modo de presentación a pantalla completa.
18. **Autoprueba integrada** (`npm run test:ui`) que ejecuta todos los experimentos, pulsa todos los botones y verifica grabación, exportación y proyectos; y 25 pruebas unitarias de física (`npm test`) contra soluciones analíticas.
