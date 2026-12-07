import type { CSSProperties, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { normalizeAssetUrl } from '../../utils/helpers';
import { SpaceImage } from './SpaceImage';
import { useSpaceImage } from './useSpaceImage';
import type { SpaceConfig, SpacePost, SpaceProfile } from './types';
import './space.css';

const fonts = {
  sans: 'system-ui, sans-serif',
  serif: 'Georgia, serif',
  mono: 'ui-monospace, monospace',
};
export function ProfileSpaceRenderer({
  config,
  profile,
  posts,
  standard = false,
  actions,
  footer,
}: {
  config: SpaceConfig;
  profile: SpaceProfile;
  posts: SpacePost[];
  standard?: boolean;
  actions?: ReactNode;
  footer?: ReactNode;
}) {
  const background = useSpaceImage(
    !standard && config.background.kind === 'image' ? config.background.mediaId : null
  );
  const avatar = normalizeAssetUrl(profile.profilePictures[0]);
  const featured = config.featuredPostIds.flatMap((id) => posts.find((p) => p.id === id) ?? []);
  const remaining = posts.filter((p) => !config.featuredPostIds.includes(p.id));
  const style = (
    standard
      ? {}
      : {
          '--space-accent': config.accent,
          fontFamily: fonts[config.font],
          backgroundColor: config.background.color,
          backgroundImage: background
            ? `url("${background}")`
            : config.background.kind === 'gradient'
              ? `linear-gradient(140deg, ${config.background.color}, ${config.background.secondColor})`
              : 'none',
        }
  ) as CSSProperties;
  return (
    <article
      className={`profile-space theme-${standard ? 'standard' : config.theme}`}
      style={style}
      aria-label={`${profile.firstName}'s profile`}
    >
      <div className="space-inner">
        <div className="space-masthead" aria-hidden="true">
          {standard ? 'MY PROFILE' : '✦ YOUR SPACE ✦'}
          <span>{standard ? 'A place to connect' : 'A little corner of the internet'}</span>
        </div>
        <header className="space-panel space-profile-header">
          {!standard && config.coverMediaId && (
            <SpaceImage id={config.coverMediaId} alt="Profile cover" className="space-cover" />
          )}
          <div className="space-identity">
            <div className={`space-avatar frame-${standard ? 'none' : config.avatarFrame}`}>
              {avatar ? <img src={avatar} alt="" /> : <span>{profile.firstName.slice(0, 1)}</span>}
            </div>
            <div>
              <h1>{profile.firstName}</h1>
              {profile.occupation && <p>{profile.occupation}</p>}
              {profile.age !== null && <p>{profile.age} years old</p>}
            </div>
          </div>
          {actions && <div className="space-actions">{actions}</div>}
        </header>
        {config.sections
          .filter((section) => section.visible)
          .map((section) => (
            <section
              className={`space-panel space-section-${section.id}`}
              key={section.id}
              aria-labelledby={`space-${section.id}`}
            >
              <h2 id={`space-${section.id}`}>
                {section.id === 'about'
                  ? 'About me'
                  : section.id === 'photos'
                    ? 'Photo wall'
                    : 'Posts'}
              </h2>
              {section.id === 'about' && (
                <p className="space-bio">{profile.bio || 'Making this space my own.'}</p>
              )}
              {section.id === 'photos' &&
                (config.galleryMediaIds.length ? (
                  <div className="space-gallery">
                    {config.galleryMediaIds.map((id, i) => (
                      <SpaceImage key={id} id={id} alt={`Profile gallery photo ${i + 1}`} />
                    ))}
                  </div>
                ) : (
                  <p>No photos added yet.</p>
                ))}
              {section.id === 'posts' && (
                <>
                  {posts.length ? (
                    <div className="space-posts">
                      {[...featured, ...remaining].map((post) => (
                        <Link
                          to={`/post/${post.id}`}
                          key={post.id}
                          className="space-post"
                          aria-label={post.caption || 'View post'}
                        >
                          {post.thumbnailUrl ? (
                            <img src={normalizeAssetUrl(post.thumbnailUrl)} alt="" loading="lazy" />
                          ) : (
                            <video
                              src={`${normalizeAssetUrl(post.videoUrl)}#t=0.001`}
                              muted
                              playsInline
                              preload="metadata"
                            />
                          )}
                          <span>
                            {config.featuredPostIds.includes(post.id) ? '★ ' : ''}
                            {post.caption || 'View post'}
                          </span>
                        </Link>
                      ))}
                    </div>
                  ) : (
                    <p>No posts yet.</p>
                  )}
                  {footer}
                </>
              )}
            </section>
          ))}
      </div>
    </article>
  );
}
