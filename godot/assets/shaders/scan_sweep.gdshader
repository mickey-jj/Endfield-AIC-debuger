shader_type canvas_item;

uniform float progress = -0.2;
uniform vec4 beam_color : source_color = vec4(0.95, 0.92, 0.16, 0.85);
uniform vec4 trail_color : source_color = vec4(0.31, 0.82, 0.91, 0.25);

void fragment() {
	float dx = UV.x - progress;
	float head = exp(-pow(dx * 55.0, 2.0));
	float trail = smoothstep(-0.22, 0.0, dx) * step(dx, 0.004);
	float scan_lines = 0.75 + 0.25 * sin(UV.y * 240.0);
	float alpha = (head * beam_color.a + trail * trail_color.a) * scan_lines;
	vec3 rgb = mix(trail_color.rgb, beam_color.rgb, clamp(head * 1.4, 0.0, 1.0));
	COLOR = vec4(rgb, clamp(alpha, 0.0, 0.85));
}
