// Pinhole camera, uniform pixel jitter and progressive linear RGB.
void main() {
    vec2 pixel = gl_FragCoord.xy + u_pixelOffset;
    seed(uvec2(pixel));
    vec2 film = pixel + (random2() - 0.5);
    vec2 ndc = 2.0 * film / u_imageSize - 1.0;
    ndc.x *= u_aspect;
    vec3 dir = normalize(u_cameraForward
        + ndc.x * u_tanFov * u_cameraRight
        + ndc.y * u_tanFov * u_cameraUp);

    vec3 color = trace(Ray(u_cameraPosition, dir));
    if (u_sampleCount > 0) {
        vec3 old = texelFetch(u_previous, ivec2(gl_FragCoord.xy), 0).rgb;
        color = mix(old, color, 1.0 / (float(u_sampleCount) + 1.0));
    }
    fragColor = vec4(color, 1.0);
}
