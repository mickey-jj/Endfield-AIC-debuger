shader_type canvas_item;

uniform sampler2D SCREEN_TEXTURE : hint_screen_texture, filter_linear_mipmap;
uniform float blur_radius : hint_range(0.0, 6.0) = 2.4;
uniform vec4 tint_color : source_color = vec4(0.05, 0.065, 0.08, 0.72);
uniform float scanline_strength : hint_range(0.0, 0.08) = 0.022;

void fragment() {
	vec2 px = SCREEN_PIXEL_SIZE * blur_radius;
	vec4 sum = texture(SCREEN_TEXTURE, SCREEN_UV) * 0.24;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2( px.x,  0.0)) * 0.12;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2(-px.x,  0.0)) * 0.12;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2( 0.0,  px.y)) * 0.12;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2( 0.0, -px.y)) * 0.12;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2( px.x,  px.y)) * 0.07;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2(-px.x,  px.y)) * 0.07;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2( px.x, -px.y)) * 0.07;
	sum += texture(SCREEN_TEXTURE, SCREEN_UV + vec2(-px.x, -px.y)) * 0.07;

	float scan = sin(FRAGCOORD.y * 1.5707963) * scanline_strength;
	vec3 mixed = mix(sum.rgb, tint_color.rgb, tint_color.a) + vec3(scan);
	COLOR = vec4(mixed, 1.0);
}
