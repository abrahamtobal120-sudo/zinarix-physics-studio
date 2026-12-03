# Ecuaciones físicas de Zinarix Physics Studio

Este documento recoge **todas** las ecuaciones que resuelven los motores de Zinarix Physics Studio, el método numérico de cada una, sus unidades y las referencias bibliográficas. Ninguna simulación está pregrabada: cada fotograma se calcula en tiempo real a partir de estas ecuaciones.

## 1. Cuerpos rígidos (`src/js/physics/rigid.js`)

Derivado de *Fable5PhysicsSandbox* (MIT) y ampliado por Zinarix.

### 1.1 Ecuaciones de Newton–Euler

```
m·dv/dt = m·g·(1 − ρf/ρ) + F_arrastre + Σ J_contacto/Δt
I·dω/dt = Σ r × J_contacto/Δt
dx/dt = v ,   dq/dt = ½·(0, ω)·q
```

- Integración: Euler semi-implícito (primero la velocidad, después la posición) con paso fijo (1/120 s por defecto, 1/480 s en el simulador lunar).
- Orientación con cuaterniones normalizados en cada paso.
- Inercia isótropa (cubo, esfera y tetraedro regular tienen tensor de inercia escalar):
  - Cubo de arista a: `I = m·a²/6`
  - Esfera de radio r: `I = 2/5·m·r²`
  - Tetraedro regular de arista a: `I = m·a²/20`, volumen `V = a³/(6√2)`
- Masa: `m = ρ·V` (o fijada directamente por el usuario).

### 1.2 Medio circundante (viscosidad y empuje)

```
Empuje de Arquímedes:  a_b = −g·ρf/ρ
Arrastre de Stokes:    F_S = 6π·η·r_eq·|v|
Arrastre cuadrático:   F_D = ½·ρf·Cd·A·|v|²
r_eq = (3V/4π)^(1/3)
```

Cd: esfera 0.47, cubo 1.05, tetraedro 0.8. Velocidad terminal resultante: `v_t = √(2·m·g·(1 − ρf/ρ)/(ρf·Cd·A))` (verificada en `test/physics.test.mjs` con error < 2 %).

### 1.3 Detección de colisiones

- Fase amplia: rejilla espacial uniforme con celda = 2·r_max.
- Convexo–convexo: Teorema del Eje Separador (SAT) sobre normales de caras y productos vectoriales de aristas; variedad de contacto por recorte del polígono incidente contra la cara de referencia (Sutherland–Hodgman), o puntos más cercanos entre aristas.
- Esfera–convexo: punto más cercano del poliedro al centro.
- Suelo finito con soporte de borde.

### 1.4 Solver de contactos (impulsos secuenciales)

```
m_N = 1 / (1/m_a + 1/m_b + I_a⁻¹|r_a × n|² + I_b⁻¹|r_b × n|²)
ΔJ_n = m_N·(v_obj − v_rel·n),   J_n acumulado ≥ 0
ΔJ_t = −m_T·(v_rel·t),           |J_t| ≤ μ·J_n            (fricción de Coulomb)
v_obj = max( (β/Δt)·max(0, δ − δ_slop),  −e·v_n⁻ )        (Baumgarte + restitución)
```

Combinación de materiales: `μ = √(μ_a·μ_b)`, `e = max(e_a, e_b)`. Por defecto β = 0.2, δ_slop = 0.01 m, 10 iteraciones.

## 2. Fluidos lagrangianos (`src/js/physics/fluid.js`)

Position Based Fluids — Macklin & Müller, *ACM TOG* 32(4), 2013.

```
Densidad SPH:      ρ_i = Σ_j m·W_poly6(x_i − x_j, h),   W_poly6 = 315/(64π h⁹)·(h² − r²)³
Restricción:       C_i = ρ_i/ρ0 − 1  (unilateral, solo C_i > 0)
Multiplicador:     λ_i = −C_i / (Σ_k |∇_k C_i|² + ε)
Gradiente:         ∇W_spiky = −45/(π h⁶)·(h − r)²·r̂
Corrección:        Δx_i = (1/ρ0)·Σ_j (λ_i + λ_j + s_corr)·m·∇W_spiky(x_i − x_j)
Anticúmulos:       s_corr = −k·(W(r)/W(Δq))⁴ / S0,  Δq = 0.2h
```

- `m = ρ0·d³` con d el espaciado inicial; `h = 2d`.
- `ε = 0.05·S0`, con `S0 = Σ|∇C|²` evaluado en una retícula interior (relajación adimensional en unidades SI).
- Viscosidad física (Müller, Charypar & Gross, 2003):
  `dv_i/dt = ν·Σ_j (m/ρ_j)(v_j − v_i)·∇²W_visc`, `∇²W_visc = 45/(π h⁶)·(h − r)`.
  Por estabilidad del esquema explícito, el factor `Δt·ν·Σ(m/ρ)∇²W` se limita a 0.45.
- XSPH (c = 0.01) para filtrar ruido numérico.
- Acoplamiento con sólidos: cada partícula que penetra en un sólido se corrige repartiendo según masas, y el sólido recibe el impulso opuesto `J = −m_p·Δx_p/Δt` (conservación del momento lineal); el par se aplica sobre el centroide de contacto.

### 2.1 Rotura de presa — referencias teóricas

```
Ritter (1892), aguas someras sin fricción:   x_f(t) = a + 2·√(g·H)·t
Martin & Moyce (1952), adimensionales:       Z = x_f/a ,  T = t·√(2g/a)
```

La solución de Ritter es una cota superior (sin fricción ni efectos verticales); la prueba automática verifica que el frente simulado avance y quede por debajo de ella. La gráfica Z(T) permite comparar con los datos publicados por Martin & Moyce.

## 3. Navier–Stokes en GPU (`src/engines/trinity`, solver de Trinity)

Solver euleriano de Trinity (© 2020 Jamie Portsmouth, MIT), sobre una retícula 3D almacenada como texturas 2D de coma flotante:

```
∂v/∂t + (v·∇)v = −∇p + f ,   ∇·v = 0
```

- Advección semi-lagrangiana con Runge–Kutta de 4.º orden.
- Proyección de presión: `∇²p = ∇·v*` por iteraciones de Jacobi; `v = v* − ∇p` (Crane, Llamas & Tariq, *GPU Gems 3*, cap. 30).
- Confinamiento de vorticidad (Fedkiw, Stam & Jensen 2001): `f = ε·Δx·(N × ω)`, `N = ∇|ω|/|∇|ω||`.
- Contornos sólidos por función de distancia con signo (SDF); fronteras del dominio de Neumann.
- Unidades de retícula: Δx = 1 vóxel, Δt = 1 paso, ρ = 1. La viscosidad es solo numérica (Euler).
- **Limitador CFL (Zinarix):** `|v| ≤ v_max` (4–5 vóx/paso) y saneamiento de NaN en la inyección, para mantener estable el esquema explícito.

### 3.1 Fuego y humo

```
Flotabilidad de Boussinesq:  f = g·[β·(T − T0) − α·ρ_hollín]·ŷ
Combustión de un paso:       ṁ = k·Y_comb·H(T − T_ign)       (H suavizado con smoothstep)
Liberación de calor:         Q̇ = ΔH_c·ṁ ;   hollín = Y_s·ṁ
Enfriamiento:                T ← T0 + (T − T0)·r            (pérdidas radiativas y de mezcla)
Perfil del quemador:         v_y = v0·(1 − (r/R)²)           (Poiseuille)
Emisión:                     L ∝ B_λ(T_K)·T⁴                 (color de cuerpo negro, Stefan–Boltzmann)
```

### 3.2 Tornado (cámara de vórtice tipo Ward)

```
Entrada con álabes:          v_θ = Γ/(2π·r),  v_r = −0.35·w_salida
Momento angular:             r·v_θ ≈ Γ/(2π) = cte. en la convergencia
Relación de remolino:        S = Γ·r0 / (2Q),   Q = w_salida·π·r_e²      (Ward 1972)
Mesociclón:                  f_θ = k·h(y)·(v_θ,Rankine − v_θ)
Vórtice de Rankine:          v_θ = V·r/R_c (r ≤ R_c) ;  V·R_c/r (r > R_c)
Estiramiento de vorticidad:  Dω_z/Dt ≈ ω_z·∂w/∂z
Ciclostrofía:                ∂p/∂r = ρ·v_θ²/r
Levantamiento de polvo:      q ∝ max(|u_h| − u*, 0)
```

### 3.3 Túnel de viento

```
Perfil NACA 00xx:            y_t = 5t·c·(0.2969√x − 0.1260x − 0.3516x² + 0.2843x³ − 0.1015x⁴)
Cuerpo de Ahmed:             L = 1044, An = 389, Al = 288 mm (escalado), radio frontal 100 mm, trasera 25°
Circulación:                 Γ = −∮ v·dl  (contorno rectangular en el plano medio)
Kutta–Joukowski:             L′ = ρ·U∞·Γ,   C_l = 2Γ/(U∞·c)
Referencia perfil delgado:   C_l ≈ 2π·α
Strouhal:                    St = f·d/U∞   (f por cruces por cero de v_y en una sonda de estela)
Estela:                      déficit = 1 − u_min/U∞ ;  semiancho b½ donde u = U∞ − Δu/2
```

Nota de honestidad científica: en un túnel cerrado con solver de presión por Jacobi de pocas iteraciones, el coeficiente de arrastre por balance de cantidad de movimiento no es fiable; por eso Zinarix **no** muestra un C_d inventado y presenta en su lugar medidas directas de la estela.

## 4. Estructuras destructibles (`src/js/physics/structure.js`)

XPBD — Macklin, Müller & Chentanez, *MIG* 2016; subpasos según Macklin et al. 2019.

```
Rigidez axial:    k = E·A/L0,   α = 1/k,   α̃ = α/Δt²
Restricción:      C = |x_i − x_j| − L0
Corrección:       Δλ = (−C − α̃·λ)/(w_i + w_j + α̃),   Δx_i = w_i·Δλ·∇C
Fuerza axial:     N = λ/Δt²   (tracción positiva),  σ = N/A
Fallo:            tracción σ ≥ σ_u ;  compresión |N| ≥ min(σ_u·A, P_cr)
Euler:            P_cr = π²·E·I/L0²,   I = A·r_g²   (biarticulada, K = 1)
Amortiguamiento:  v ← v·(1 − c·Δt)
```

Materiales (valores de referencia): acero S275 (E = 210 GPa, σ_u = 430 MPa, ρ = 7850 kg/m³); aluminio 6061-T6 (69 GPa, 310 MPa, 2700); madera de pino paralela a la fibra (11 GPa, 40 MPa, 500); hormigón armado equivalente (30 GPa, 25 MPa, 2500).

La carga móvil reparte su peso `W = m·g` entre los nodos del tablero por interpolación lineal; si el tramo pierde sus barras, la carga pasa a caída libre.

## 5. Mecánica celeste (`src/js/physics/nbody.js`)

```
d²r_i/dt² = Σ_j G·m_j·(r_j − r_i)/(|r_j − r_i|² + ε²)^{3/2}
```

- Unidades: UA, día, GM (k² = 0.01720209895² UA³/día² para el Sol).
- Integrador simpléctico de Yoshida (1990), 4.º orden: `w1 = 1/(2 − 2^{1/3})`, `w0 = −2^{1/3}/(2 − 2^{1/3})`; alternativa Velocity-Verlet.
- Condiciones iniciales: elementos keplerianos J2000.0 (Standish, JPL), `M = L − ϖ`, `ω = ϖ − Ω`, ecuación de Kepler `M = E − e·sin E` (Newton–Raphson), paso al marco eclíptico por rotaciones (Ω, I, ω), sistema baricéntrico.
- Masas: razones Sol/planeta IAU/JPL (DE405).
- Colisiones: fusión perfectamente inelástica con radios físicos; conserva masa y momento.
- Verificación: año sideral medido 365.26 d (real 365.256 d), error de energía < 1e-9 por año.

## 6. Simulador de gravedad lunar (`src/js/experiments/lunar.js`)

```
Caída libre:     y(t) = h − ½gt²,   t = √(2h/g)
Con aire:        m·dv/dt = −m·g + ½ρCdA·v² + 6πηr·v
Tiro parabólico: R = v0²·sin(2θ)/g,   h_max = v0²·sin²θ/(2g)
Rebote:          h_n = h0·e^{2n}
Péndulo:         θ̈ = −(g/L)·sin θ  (RK4);   T ≈ 2π√(L/g)·(1 + θ0²/16 + 11θ0⁴/3072)
```

Gravedades superficiales (NASA Planetary Fact Sheet): Luna 1.62, Marte 3.71, Venus 8.87, Júpiter 24.79 (nivel de 1 bar), Titán 1.352, Plutón 0.62 m/s².

## 7. Referencias

- Macklin, M. & Müller, M. (2013). Position Based Fluids. *ACM Transactions on Graphics* 32(4).
- Müller, M., Charypar, D. & Gross, M. (2003). Particle-Based Fluid Simulation for Interactive Applications. *SCA*.
- Macklin, M., Müller, M. & Chentanez, N. (2016). XPBD: Position-Based Simulation of Compliant Constrained Dynamics. *MIG*.
- Macklin, M. et al. (2019). Small Steps in Physics Simulation. *SCA*.
- Fedkiw, R., Stam, J. & Jensen, H. W. (2001). Visual Simulation of Smoke. *SIGGRAPH*.
- Crane, K., Llamas, I. & Tariq, S. (2008). Real-Time Simulation and Rendering of 3D Fluids. *GPU Gems 3*, cap. 30.
- Ritter, A. (1892). Die Fortpflanzung der Wasserwellen. *Z. Ver. Deutsch. Ing.* 36.
- Martin, J. C. & Moyce, W. J. (1952). An experimental study of the collapse of liquid columns on a rigid horizontal plane. *Phil. Trans. R. Soc. A* 244.
- Ward, N. B. (1972). The exploration of certain features of tornado dynamics using a laboratory model. *J. Atmos. Sci.* 29.
- Ahmed, S. R., Ramm, G. & Faltin, G. (1984). Some salient features of the time-averaged ground vehicle wake. *SAE 840300*.
- Yoshida, H. (1990). Construction of higher order symplectic integrators. *Phys. Lett. A* 150.
- Standish, E. M. Keplerian Elements for Approximate Positions of the Major Planets. JPL Solar System Dynamics.
- Catto, E. (2005). Iterative Dynamics with Temporal Coherence. *GDC* (impulsos secuenciales).
