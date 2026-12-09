import { COLOR_HEX, type Profile } from '../shared/profiles';

export function Avatar({ profile, size = 34 }: { profile: Pick<Profile, 'name' | 'emoji' | 'color'>; size?: number }) {
  const initial = [...(profile.name.trim() || '?')][0]!.toUpperCase();
  return (
    <span
      className="avatar"
      aria-hidden="true"
      style={
        profile.emoji
          ? {
              width: size,
              height: size,
              fontSize: size * 0.5,
              background: `color-mix(in srgb, ${COLOR_HEX[profile.color]} 22%, var(--bg))`,
              boxShadow: `inset 0 0 0 2px ${COLOR_HEX[profile.color]}`,
            }
          : { width: size, height: size, background: COLOR_HEX[profile.color], fontSize: size * 0.45 }
      }
    >
      {profile.emoji || initial}
    </span>
  );
}
