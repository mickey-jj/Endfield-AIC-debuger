shader_type canvas_item;

uniform vec4 base_color : source_color = vec4(0.055, 0.070, 0.082, 0.94);
uniform vec4 grid_color : source_color = vec4(0.95, 0.92, 0.16, 0.06);
uniform vec4 scan_color : source_color = vec4(0.31, 0.82, 0.91, 0.07);
uniform float time_sec = 0.0;
uniform vec2 view_size = vec2(1920.0, 1080.0);

void fragment() {
	vec2 uv = UV;
	vec2 px = uv * view_size;
	float gx = step(0.97, fract(px.x / 64.0));
	float gy = step(0.97, fract(px.y / 64.0));
	float grid = max(gx, gy);
	float scan_line = sin(px.y * 0.45 + time_sec * 1.6) * 0.5 + 0.5;
	float sweep = exp(-pow((uv.y - fract(time_sec * 0.18)) * 9.0, 2.0));
	float dist = length(uv - vec2(0.5, 0.5));
	float vignette = smoothstep(0.25, 0.95, dist);

	vec4 col = base_color;
	col.rgb += grid_color.rgb * grid * grid_color.a;
	col.rgb += scan_color.rgb * (sweep * 0.65 + scan_line * 0.08) * scan_color.a;
	col.rgb *= (1.0 - vignette * 0.35);
	COLOR = col;
}
