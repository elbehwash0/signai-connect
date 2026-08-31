import { Renderer, Program, Mesh, Color, Triangle } from 'ogl';
import { useEffect, useRef } from 'react';

import './Aurora.css';

/**
 * Aurora — React Bits' component (JS + CSS variant), on ogl.
 *
 * The shader, the colour ramp macro and the render loop are the upstream source
 * unchanged, so the shape is the one from reactbits.dev: a single curtain across
 * the top of the container whose lower edge is driven by simplex noise.
 *
 * Four additions, all outside the shader:
 *  - `prefers-reduced-motion` scales the clock down instead of stopping it, so a
 *    reader who asked for less motion gets a slow drift rather than a still
 *    image that is indistinguishable from a broken canvas.
 *  - A `ResizeObserver` alongside the window listener: this instance is
 *    `position: fixed`, and a viewport change does not always reach a resize
 *    handler before the first paint.
 *  - The frame loop halves its rate while `html[data-route-animating]` is set, so
 *    a page transition does not share its whole frame budget with a full-viewport
 *    shader — but the curtain keeps moving, because a WebGL canvas that stops
 *    drawing goes blank rather than still (`preserveDrawingBuffer`).
 *  - A debug handle on the container (`__aurora`) so the loop can be proved to
 *    be running from the console rather than judged by eye.
 *
 * And one in it: `mouseInteraction` (off by default) leans the curtain toward the
 * pointer. With it off, `uMouseStrength` is 0 and every added line multiplies out
 * to the upstream result.
 */

const VERT = `#version 300 es
in vec2 position;
void main() {
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const FRAG = `#version 300 es
precision highp float;

uniform float uTime;
uniform float uAmplitude;
uniform vec3 uColorStops[3];
uniform vec2 uResolution;
uniform float uBlend;
/* Pointer position in 0..1 of the viewport, already smoothed on the CPU, and how
   much of it to apply (0 disables every line below). */
uniform vec2 uMouse;
uniform float uMouseStrength;

out vec4 fragColor;

vec3 permute(vec3 x) {
  return mod(((x * 34.0) + 1.0) * x, 289.0);
}

float snoise(vec2 v){
  const vec4 C = vec4(
      0.211324865405187, 0.366025403784439,
      -0.577350269189626, 0.024390243902439
  );
  vec2 i  = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);

  vec3 p = permute(
      permute(i.y + vec3(0.0, i1.y, 1.0))
    + i.x + vec3(0.0, i1.x, 1.0)
  );

  vec3 m = max(
      0.5 - vec3(
          dot(x0, x0),
          dot(x12.xy, x12.xy),
          dot(x12.zw, x12.zw)
      ),
      0.0
  );
  m = m * m;
  m = m * m;

  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0*a0 + h*h);

  vec3 g;
  g.x  = a0.x  * x0.x  + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

struct ColorStop {
  vec3 color;
  float position;
};

#define COLOR_RAMP(colors, factor, finalColor) {              \
  int index = 0;                                            \
  for (int i = 0; i < 2; i++) {                               \
     ColorStop currentColor = colors[i];                    \
     bool isInBetween = currentColor.position <= factor;    \
     index = int(mix(float(index), float(i), float(isInBetween))); \
  }                                                         \
  ColorStop currentColor = colors[index];                   \
  ColorStop nextColor = colors[index + 1];                  \
  float range = nextColor.position - currentColor.position; \
  float lerpFactor = (factor - currentColor.position) / range; \
  finalColor = mix(currentColor.color, nextColor.color, lerpFactor); \
}

void main() {
  vec2 uv = gl_FragCoord.xy / uResolution;

  ColorStop colors[3];
  colors[0] = ColorStop(uColorStops[0], 0.0);
  colors[1] = ColorStop(uColorStops[1], 0.5);
  colors[2] = ColorStop(uColorStops[2], 1.0);

  vec3 rampColor;
  COLOR_RAMP(colors, uv.x, rampColor);

  /* ── Pointer response ──
     Two effects, both driven by the same smoothed position, and both zero when
     uMouseStrength is 0 — so with the interaction switched off this compiles down
     to the upstream shader's behaviour exactly.

     1. The noise field is shifted sideways, so moving across the page pushes the
        whole pattern rather than only bending it locally.
     2. A soft Gaussian centred on the cursor's x lowers the curtain's floor
        there, which lifts the light toward the pointer. The height term is
        subtracted below, so a smaller value means more aurora. The bump is wide
        (about a third of the width) because a narrow one reads as a spotlight
        following the mouse, which is a gimmick; a wide one reads as the light
        leaning. */
  float shift = (uMouse.x - 0.5) * 0.55 * uMouseStrength;
  float pull = exp(-pow((uv.x - uMouse.x) * 2.6, 2.0)) * uMouseStrength
             * (0.18 + 0.22 * uMouse.y);

  float height = snoise(vec2(uv.x * 2.0 + uTime * 0.1 + shift, uTime * 0.25)) * 0.5 * uAmplitude;
  height = exp(height);
  height -= pull;
  height = (uv.y * 2.0 - height + 0.2);
  float intensity = 0.6 * height;

  float midPoint = 0.20;
  float auroraAlpha = smoothstep(midPoint - uBlend * 0.5, midPoint + uBlend * 0.5, intensity);

  vec3 auroraColor = intensity * rampColor;

  fragColor = vec4(auroraColor * auroraAlpha, auroraAlpha);
}
`;

export default function Aurora(props) {
    const { colorStops = ['#5227FF', '#7cff67', '#5227FF'], amplitude = 1.0, blend = 0.5 } = props;
    const propsRef = useRef(props);
    propsRef.current = props;

    const ctnDom = useRef(null);

    useEffect(() => {
        const ctn = ctnDom.current;
        if (!ctn) return;

        const renderer = new Renderer({
            alpha: true,
            premultipliedAlpha: true,
            antialias: true,
            /* The fix for "the background disappears and then comes back a few
               milliseconds into a transition".
               A WebGL drawing buffer is cleared the moment the browser composites
               it, unless this is set. So the loop below yielding a frame does not
               freeze the picture — it erases it: the canvas goes fully
               transparent on the next composite, and the curtain reappears only
               when drawing resumes. That is not a pause, it is a blank, and it
               was visible on every navigation.
               Kept true even though the loop now draws straight through a
               transition, because `paused` still stops it on the routes that
               cover this layer, and coming back from one of those must not flash
               an empty frame either. The cost is that the driver cannot discard
               the buffer after compositing; for one full-screen quad that is not
               measurable. */
            preserveDrawingBuffer: true,
        });
        const gl = renderer.gl;
        gl.clearColor(0, 0, 0, 0);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.canvas.style.backgroundColor = 'transparent';

        let program;
        /* Set once the mesh exists. `resize` can be reached from the
           `ResizeObserver`'s first callback, which is scheduled the moment it
           observes, and rendering needs both halves of the pipeline. */
        let ready = false;
        let sizedW = -1;
        let sizedH = -1;

        /**
         * Resize, and draw the new buffer before anything can composite it.
         *
         * The draw is the fix for the last of the "flashy effect on every
         * transition", and it is the one place the reader's own guess — that it came
         * from the background — was right. `setSize` reallocates the drawing buffer,
         * and a fresh buffer is empty; `preserveDrawingBuffer` preserves what was
         * drawn into a buffer, it cannot preserve a buffer that never existed. So the
         * canvas is blank from the resize until the loop's next tick, and during a
         * transition that tick may be half a frame away (the half-rate skip below) or
         * arbitrarily far (`paused` on the landing and auth routes).
         *
         * And it fires on *navigations*, not just on window resizes: this layer is
         * `position: fixed; inset: 0`, so its width is the viewport minus the
         * scrollbar, and moving between a page that scrolls and a page that does not
         * changes that by the width of the scrollbar. Which is most pairs of pages on
         * this site. (`scrollbar-gutter: stable` in `index.css` now reserves the
         * track so the width stops changing at all — this is the belt to that
         * braces, and it also covers a real window resize mid-transition.)
         *
         * Guarded on the dimensions actually changing, because `ResizeObserver` fires
         * once on observe and again on every layout that touches the box.
         */
        function resize() {
            if (!ctn) return;
            const width = ctn.offsetWidth;
            const height = ctn.offsetHeight;
            if (width === sizedW && height === sizedH) return;
            sizedW = width;
            sizedH = height;
            renderer.setSize(width, height);
            if (!ready) return;
            program.uniforms.uResolution.value = [width, height];
            renderer.render({ scene: mesh });
        }
        window.addEventListener('resize', resize);
        const ro = new ResizeObserver(resize);
        ro.observe(ctn);

        const geometry = new Triangle(gl);
        if (geometry.attributes.uv) {
            delete geometry.attributes.uv;
        }

        const colorStopsArray = colorStops.map((hex) => {
            const c = new Color(hex);
            return [c.r, c.g, c.b];
        });

        program = new Program(gl, {
            vertex: VERT,
            fragment: FRAG,
            uniforms: {
                uTime: { value: 0 },
                uAmplitude: { value: amplitude },
                uColorStops: { value: colorStopsArray },
                uResolution: { value: [ctn.offsetWidth, ctn.offsetHeight] },
                uBlend: { value: blend },
                uMouse: { value: [0.5, 0.5] },
                uMouseStrength: { value: 0 },
            },
        });

        const mesh = new Mesh(gl, { geometry, program });
        ready = true;
        ctn.appendChild(gl.canvas);

        /* Quarter speed under `prefers-reduced-motion`, not a freeze: the request
           is for less motion, and on Windows the flag is set by "show animations:
           off", where a hard stop would look like the canvas never started. */
        const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

        /* ── Pointer tracking ──
           The listener is on `window`, not on the canvas: this layer is
           `pointer-events: none` and must stay that way, so it can never receive
           an event of its own. Listening on the window means the aurora responds
           over the cards and buttons too, without intercepting anything from them.
           `pointermove` covers mouse, pen and touch-drag in one.

           The target is stored raw and chased with an exponential follow in the
           frame loop rather than written straight into the uniform. A direct write
           makes the light snap around with the cursor, which is what makes this
           kind of effect feel cheap; the lag is the whole difference. */
        const target = [0.5, 0.5];
        const current = [0.5, 0.5];
        let seen = false;
        const onPointer = (e) => {
            target[0] = e.clientX / window.innerWidth;
            // Flipped: GL's y runs up from the bottom, the pointer's runs down.
            target[1] = 1 - e.clientY / window.innerHeight;
            seen = true;
        };
        const onLeave = () => {
            // Drift back to centre when the pointer leaves, so the light does not
            // stay parked wherever it last was.
            target[0] = 0.5;
            target[1] = 0.5;
        };
        window.addEventListener('pointermove', onPointer, { passive: true });
        document.addEventListener('pointerleave', onLeave);

        let animateId = 0;
        let frames = 0;
        let lastT = 0;
        /* The ramp is re-read every frame so a theme toggle applies live, but
           `new Color(hex)` three times per frame is three allocations per frame
           for a value that changes twice a session. Keyed on the joined hex
           string: same string, same array, no allocation. */
        let rampKey = '';
        let ramp = colorStopsArray;
        const root = document.documentElement;
        /* Alternates while a route is changing, so the curtain keeps moving at
           about half rate instead of stopping — see the note in `update`. */
        let skip = false;
        const update = (t) => {
            animateId = requestAnimationFrame(update);
            /* ── Yield the frame ──
               `paused` is for a route that does not show this layer at all — the
               landing hero and the auth screens cover it completely. The context
               is deliberately kept alive, so arriving on a page that *does* show
               it costs nothing; it simply stops drawing while nobody can see it.
               With `preserveDrawingBuffer` above, the last frame stays on the
               canvas for the whole time it is hidden, so the fade back in has
               something to fade.

               `frames > 0` guards it. Whatever else is true, the canvas draws its
               first frame: a layer that is blank because it has never rendered
               looks exactly like a layer that is broken, and this is the line
               that keeps the two apart. */
            if (frames > 0 && propsRef.current.paused) {
                lastT = t;
                return;
            }
            /* ── A route change ──
               A full-viewport fragment shader plus this callback is the single
               largest recurring cost on the page, and a page transition is the
               one moment that needs the frame budget for the reveal's blur. So
               this used to bail out entirely for the length of a transition — and
               that is what the reader saw as the background vanishing, because
               not drawing a WebGL canvas is not the same as leaving it alone.

               Half rate is the honest middle: the reveal gets most of the budget
               back, and the curtain never stops. It drifts at `speed` 0.45, where
               30fps for half a second is not perceptible — a dropped frame in the
               reveal is. */
            if (frames > 0 && root.hasAttribute('data-route-animating')) {
                skip = !skip;
                if (skip) {
                    lastT = t;
                    return;
                }
            }
            const { time = t * 0.01, speed = 1.0 } = propsRef.current;
            program.uniforms.uTime.value = time * speed * 0.1 * (reduced.matches ? 0.25 : 1);
            program.uniforms.uAmplitude.value = propsRef.current.amplitude ?? 1.0;
            program.uniforms.uBlend.value = propsRef.current.blend ?? blend;

            /* Frame-rate independent follow: the same 1/e time constant on a 144Hz
               screen as on a 60Hz one. ~0.22s to close most of the distance. */
            const dt = lastT ? Math.min((t - lastT) / 1000, 0.1) : 0.016;
            lastT = t;
            const k = 1 - Math.exp(-dt / 0.22);
            current[0] += (target[0] - current[0]) * k;
            current[1] += (target[1] - current[1]) * k;
            program.uniforms.uMouse.value = current;

            const wants = propsRef.current.mouseInteraction ?? false;
            const strength = wants && seen ? (propsRef.current.mouseStrength ?? 1) : 0;
            // Ramped rather than switched, so the first pointer move eases in
            // instead of the curtain jumping the moment the cursor appears.
            const cap = reduced.matches ? 0.35 : 1;
            program.uniforms.uMouseStrength.value +=
                (strength * cap - program.uniforms.uMouseStrength.value) * k;

            const stops = propsRef.current.colorStops ?? colorStops;
            const key = stops.join('|');
            if (key !== rampKey) {
                rampKey = key;
                ramp = stops.map((hex) => {
                    const c = new Color(hex);
                    return [c.r, c.g, c.b];
                });
            }
            program.uniforms.uColorStops.value = ramp;
            frames += 1;
            renderer.render({ scene: mesh });
        };
        animateId = requestAnimationFrame(update);

        resize();

        ctn.__aurora = {
            frames: () => frames,
            time: () => program.uniforms.uTime.value,
            running: () => animateId !== 0,
            mouse: () => [...current],
            strength: () => program.uniforms.uMouseStrength.value,
            /* Test hook: place the pointer without a real event. */
            setMouse: (x, y) => {
                target[0] = x;
                target[1] = y;
                seen = true;
            },
            /* Runs one frame at a timestamp you supply. The rAF loop is the real
               driver; this exists so the pipeline can be checked in a tab that is
               not compositing, where no frame is ever scheduled. The pending
               frame is cancelled first, so this can never leave two loops. */
            step: (t) => {
                cancelAnimationFrame(animateId);
                update(t);
            },
        };

        return () => {
            cancelAnimationFrame(animateId);
            animateId = 0;
            window.removeEventListener('resize', resize);
            window.removeEventListener('pointermove', onPointer);
            document.removeEventListener('pointerleave', onLeave);
            ro.disconnect();
            delete ctn.__aurora;
            if (ctn && gl.canvas.parentNode === ctn) {
                ctn.removeChild(gl.canvas);
            }
            gl.getExtension('WEBGL_lose_context')?.loseContext();
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [amplitude]);

    return <div ref={ctnDom} className={`aurora-container ${props.className || ''}`.trim()} />;
}
