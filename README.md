<p align="center"><img src="build/icon.png" width="128" alt="Zinarix"></p>
<h1 align="center">Zinarix Physics Studio</h1>
<p align="center">Estudio de simulación física 3D de código abierto · Windows · macOS · Linux · funciona sin internet</p>

Zinarix Physics Studio es una aplicación de escritorio en español para experimentar con física en tiempo real: líquidos, fuego y humo volumétrico en GPU, tornados, túnel de viento, colisiones 3D, destrucción de estructuras y mecánica celeste. Todo se calcula en vivo a partir de las ecuaciones físicas documentadas — no hay simulaciones pregrabadas ni datos inventados.

## Experimentos

| Experimento | Motor | Qué muestra |
|---|---|---|
| 🌊 Rotura de una presa | PBF/SPH (CPU) | Frente de onda vs. Ritter y Martin & Moyce, objetos flotantes acoplados |
| 🌉 Colapso de un puente | XPBD (CPU) | Celosía Warren, tensión por barra, rotura por tracción y pandeo de Euler |
| 🌪 Tornado | Navier–Stokes (GPU) | Cámara de vórtice tipo Ward, perfil de Rankine, déficit de presión |
| 🪐 Sistema solar interactivo | N-cuerpos (CPU) | Efemérides J2000 de JPL, Kepler, conservación de energía, colisiones |
| 🌙 Simulador de gravedad lunar | Rígidos (CPU) | Tierra vs. Luna: martillo y pluma, tiro, rebote, péndulo |
| 💨 Túnel de viento experimental | Navier–Stokes (GPU) | Esfera, cilindro, NACA 0012, cuerpo de Ahmed, Strouhal, C_l |
| 🔥 Fuego y humo volumétrico | Navier–Stokes (GPU) | Combustión, flotabilidad, hollín, emisión de cuerpo negro |
| 🧱 Editor de escenarios | Rígidos (CPU) | Colisiones 3D, materiales, medios viscosos, demolición |
| 🧪 Biblioteca Trinity | Navier–Stokes (GPU) | Las 21 escenas originales de Trinity |

## Funciones

Gravedad vectorial personalizable · masa, densidad, fricción, restitución y viscosidad editables · cámara libre 3D (órbita y vuelo WASD) · editor de escenarios con selección y gizmo · gráficas científicas en tiempo real con curvas teóricas · cámara lenta · grabación de vídeo WebM, capturas PNG y exportación CSV/JSON · editor de programación (JavaScript «Zinarix Script» y GLSL del solver GPU) · proyectos locales `.zinarix` · modo de presentación · detección automática del hardware con niveles bajo/medio/alto/ultra y aceleración por GPU.

## Instalar

Descarga el instalador de la sección **Releases** para tu sistema:

- Windows: `Zinarix-Physics-Studio-x.y.z-win-x64.exe` (instalador) o `...-portable.exe`
- macOS: `.dmg` o `.zip`
- Linux: `.AppImage`, `.deb` o `.tar.gz`

## Desarrollo

```bash
npm install
npm start          # ejecutar
npm test           # 25 pruebas de física contra soluciones analíticas
npm run test:ui    # autoprueba completa de la interfaz (todos los experimentos y botones)
npm run dist:win   # compilar para Windows (dist:mac / dist:linux en sus sistemas)
```

## Documentación

- [Ecuaciones físicas](docs/ECUACIONES.md)
- [Aportaciones originales de Zinarix](docs/APORTACIONES_ZINARIX.md)
- [Arquitectura](docs/ARQUITECTURA.md)
- [Auditoría de licencias](docs/LICENCIAS.md)

## Créditos y licencias

Zinarix Physics Studio se publica bajo licencia **MIT**. Incluye y conserva las licencias de:

- [Trinity](https://github.com/portsmouth/Trinity) © 2020 Jamie Portsmouth — MIT (solver Navier–Stokes en GPU)
- [Fable5PhysicsSandbox](https://github.com/l2icks0r/Fable5PhysicsSandbox) © 2026 l2icks0r! — MIT (base del motor de cuerpos rígidos)
- three.js, CodeMirror, jQuery, Electron — MIT · dat.GUI — Apache-2.0

Textos completos en [`THIRD_PARTY_LICENSES/`](THIRD_PARTY_LICENSES) y en la aplicación (Ayuda → Créditos y licencias).
