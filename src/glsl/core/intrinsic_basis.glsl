// Columns of the forward tangent rotation. q is unit length.
mat3 intrinsic_basis(vec4 q) {
    vec3 x = 2.0 * q.x * q.xyz;
    vec3 y = 2.0 * q.y * q.xyz;
    vec3 z = 2.0 * q.z * q.xyz;
    vec3 w = 2.0 * q.w * q.xyz;
    return mat3(vec3(1.0-y.y-z.z, x.y+w.z, x.z-w.y),
                vec3(x.y-w.z, 1.0-x.x-z.z, y.z+w.x),
                vec3(x.z+w.y, y.z-w.x, 1.0-x.x-y.y));
}
