import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowLeft, BadgeCheck } from 'lucide-react';
import { api } from '../lib/api';
import { spaceApi } from '../features/space/api';
import { ProfileSpaceRenderer } from '../features/space/ProfileSpaceRenderer';
import { SpaceImage } from '../features/space/SpaceImage';
import { applyTheme, themes } from '../features/space/themes';
import type {
  SpaceConfig,
  SpaceMedia,
  SpacePost,
  SpaceProfile,
  SpaceRevision,
  SpaceState,
  SpaceTheme,
} from '../features/space/types';
import '../features/space/space.css';

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'Please try again.';
export default function YourSpace() {
  const navigate = useNavigate();
  const [space, setSpace] = useState<SpaceState | null>(null);
  const [config, setConfig] = useState<SpaceConfig | null>(null);
  const [profile, setProfile] = useState<SpaceProfile | null>(null);
  const [media, setMedia] = useState<SpaceMedia[]>([]);
  const [posts, setPosts] = useState<SpacePost[]>([]);
  const [revisions, setRevisions] = useState<SpaceRevision[]>([]);
  const [nextRevision, setNextRevision] = useState<number | null>(null);
  const [uploads, setUploads] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [available, setAvailable] = useState(false);
  const [status, setStatus] = useState('Loading…');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [standard, setStandard] = useState(false);
  const current = useRef<SpaceConfig | null>(null);
  const version = useRef(0);
  const saved = useRef('');
  const inFlight = useRef<Promise<void> | null>(null);
  const blocked = useRef(false);
  const loadSequence = useRef(0);
  const dirty = config !== null && JSON.stringify(config) !== saved.current;

  const accept = useCallback((state: SpaceState) => {
    version.current = state.draftVersion;
    saved.current = JSON.stringify(state.draft);
    current.current = state.draft;
    setConfig(state.draft);
    setSpace(state);
    setStatus('Saved');
  }, []);
  const history = useCallback(async () => {
    const result = await spaceApi.revisions();
    setRevisions(result.revisions);
    setNextRevision(result.next);
  }, []);
  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    setError('');
    setBusy(true);
    try {
      await inFlight.current?.catch(() => {});
      const capabilities = await spaceApi.capabilities();
      setAvailable(capabilities.enabled);
      setUploads(capabilities.uploads);
      if (!capabilities.enabled) return;
      const [own, identity, postData] = await Promise.all([
        spaceApi.own(),
        api.get<{ user: { id: string } }>('/users/profile'),
        api.get<{ posts: SpacePost[] }>('/spaces/me/posts'),
      ]);
      const publicIdentity = await api.get<{ user: SpaceProfile }>(`/users/${identity.user.id}`);
      if (sequence !== loadSequence.current) return;
      accept(own.space);
      setMedia(own.media);
      setProfile(publicIdentity.user);
      setPosts(postData.posts);
      blocked.current = false;
      setConflict(false);
      await history();
    } catch (err) {
      setError(errorText(err));
    } finally {
      if (sequence === loadSequence.current) {
        setLoaded(true);
        setBusy(false);
      }
    }
  }, [accept, history]);
  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(async (): Promise<void> => {
    if (blocked.current) throw new Error('Reload the latest draft to resolve this conflict.');
    if (inFlight.current) {
      await inFlight.current;
      return save();
    }
    if (!current.current || JSON.stringify(current.current) === saved.current) return;
    const operation = async () => {
      while (current.current && JSON.stringify(current.current) !== saved.current) {
        const snapshot = current.current;
        setStatus('Saving…');
        try {
          const result = await spaceApi.save(version.current, snapshot);
          version.current = result.space.draftVersion;
          saved.current = JSON.stringify(snapshot);
          setSpace(result.space);
          setStatus('Saved');
          setError('');
        } catch (err) {
          if ((err as { status?: number }).status === 409) {
            blocked.current = true;
            setConflict(true);
          }
          setStatus('Not saved');
          setError(errorText(err));
          throw err;
        }
      }
    };
    inFlight.current = operation();
    try {
      await inFlight.current;
    } finally {
      inFlight.current = null;
    }
  }, []);
  useEffect(() => {
    if (!config || blocked.current) return;
    const timeout = window.setTimeout(() => {
      void save().catch(() => {});
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [config, save]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (current.current && JSON.stringify(current.current) !== saved.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  useEffect(() => {
    const followLink = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest('a') : null;
      if (
        !anchor ||
        anchor.origin !== location.origin ||
        anchor.pathname === location.pathname ||
        event.button !== 0 ||
        event.ctrlKey ||
        event.metaKey ||
        anchor.target === '_blank'
      )
        return;
      if (!current.current || JSON.stringify(current.current) === saved.current) return;
      event.preventDefault();
      event.stopPropagation();
      void save()
        .then(() => navigate(anchor.pathname + anchor.search + anchor.hash))
        .catch(() => {});
    };
    document.addEventListener('click', followLink, true);
    return () => {
      document.removeEventListener('click', followLink, true);
    };
  }, [navigate, save]);

  function edit(update: (previous: SpaceConfig) => SpaceConfig) {
    if (!current.current) return;
    const next = update(current.current);
    current.current = next;
    setConfig(next);
    setStatus('Unsaved changes');
    setNotice('');
  }
  async function action(operation: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await save();
      await operation();
    } catch (err) {
      if ((err as { status?: number }).status === 409) {
        blocked.current = true;
        setConflict(true);
      }
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    await action(async () => {
      const result = await spaceApi.publish(version.current);
      accept(result.space);
      setNotice('Your Space is published. Your profile visibility has not changed.');
      await history();
    });
  }
  function move(index: number, direction: -1 | 1) {
    edit((previous) => {
      const sections = [...previous.sections];
      [sections[index], sections[index + direction]] = [
        sections[index + direction],
        sections[index],
      ];
      return { ...previous, sections };
    });
    setNotice('Section order updated.');
  }
  async function upload(file?: File) {
    if (!file) return;
    if (
      file.size > 8 * 1024 * 1024 ||
      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
    ) {
      setError('Choose a JPEG, PNG, or WebP image up to 8 MB.');
      return;
    }
    await action(async () => {
      const item = await spaceApi.upload(file);
      setMedia((previous) => [item, ...previous]);
      setNotice('Image uploaded privately. Choose where to use it, then publish.');
    });
  }
  async function remove(id: string) {
    await action(async () => {
      await spaceApi.remove(id);
      setMedia((previous) => previous.filter((item) => item.id !== id));
      edit((previous) => ({
        ...previous,
        coverMediaId: previous.coverMediaId === id ? null : previous.coverMediaId,
        background: {
          ...previous.background,
          mediaId: previous.background.mediaId === id ? null : previous.background.mediaId,
        },
        galleryMediaIds: previous.galleryMediaIds.filter((item) => item !== id),
      }));
      await save();
      setNotice('Image deleted. It is no longer available in published versions.');
    });
  }
  function downloadDraft() {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(current.current, null, 2)], { type: 'application/json' })
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'your-space-draft.json';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="space-editor lg:pl-[220px]">
      <header className="space-editor-bar">
        <Link
          className="space-button"
          to="/profile"
          onClick={(event) => {
            if (dirty || busy) {
              event.preventDefault();
              setError(
                'Save your draft before leaving, or download a copy if saving is unavailable.'
              );
            }
          }}
        >
          <ArrowLeft size={16} /> My profile
        </Link>
        <h1>Your Space</h1>
        <p className="text-slate-300 mt-2">Make yourself at home. A profile that feels like you.</p>
        {config && (
          <a className="space-button mt-3" href="#space-preview">
            Preview my Space
          </a>
        )}
        {space && (
          <div className="space-control-row">
            <span role="status" aria-live="polite">
              {status}
              {space.enabled ? ' · Custom appearance is live' : ' · Standard profile is live'}
            </span>
            <button className="space-primary" onClick={publish} disabled={busy || conflict}>
              {busy
                ? 'Working…'
                : !space.publishedRevisionId
                  ? 'Publish & enable Your Space'
                  : space.enabled
                    ? 'Publish changes'
                    : 'Publish & enable Your Space'}
            </button>
          </div>
        )}
        {error && (
          <div role="alert" className="space-editor-notice">
            {error}
            {config && (
              <div className="flex gap-2 flex-wrap mt-3">
                {!conflict && (
                  <button onClick={() => void save().catch(() => {})}>Retry save</button>
                )}
                <button onClick={downloadDraft}>Download draft</button>
                <button disabled={busy} onClick={() => void load()}>
                  Discard local changes & reload
                </button>
              </div>
            )}
            {!config && <button onClick={() => void load()}>Retry</button>}
          </div>
        )}
        {notice && (
          <p className="space-editor-notice" role="status">
            {notice}
          </p>
        )}
      </header>
      {!loaded ? (
        <p className="p-8" role="status">
          Loading your Space…
        </p>
      ) : !available ? (
        <p className="p-8">Your Space is not available yet. Your standard profile is unchanged.</p>
      ) : config && profile && space ? (
        <div className="space-editor-layout">
          <div className="space-editor-controls" id="space-controls">
            <fieldset disabled={busy || conflict}>
              <section className="space-editor-group">
                <h2>01 / Pick a starting point</h2>
                <div className="space-theme-grid">
                  {(Object.keys(themes) as SpaceTheme[]).map((key) => (
                    <button
                      key={key}
                      aria-pressed={config.theme === key}
                      onClick={() => edit((previous) => applyTheme(previous, key))}
                    >
                      <span
                        className="space-swatch"
                        style={{
                          background: `linear-gradient(130deg,${themes[key].background},${themes[key].accent})`,
                        }}
                      />
                      {themes[key].name}
                      <small>{themes[key].description}</small>
                    </button>
                  ))}
                </div>
              </section>
              <section className="space-editor-group">
                <h2>02 / Set the mood</h2>
                <label>
                  Font
                  <select
                    value={config.font}
                    onChange={(event) =>
                      edit((previous) => ({
                        ...previous,
                        font: event.target.value as SpaceConfig['font'],
                      }))
                    }
                  >
                    <option value="sans">Clean sans serif</option>
                    <option value="serif">Classic serif</option>
                    <option value="mono">Retro monospace</option>
                  </select>
                </label>
                <label>
                  Accent color
                  <input
                    type="color"
                    value={config.accent}
                    onChange={(event) =>
                      edit((previous) => ({ ...previous, accent: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Background
                  <select
                    value={config.background.kind}
                    onChange={(event) =>
                      edit((previous) => ({
                        ...previous,
                        background: {
                          ...previous.background,
                          kind: event.target.value as SpaceConfig['background']['kind'],
                        },
                      }))
                    }
                  >
                    <option value="solid">Solid color</option>
                    <option value="gradient">Two-color gradient</option>
                    <option value="image">Image from my library</option>
                  </select>
                </label>
                <label>
                  Background color
                  <input
                    type="color"
                    value={config.background.color}
                    onChange={(event) =>
                      edit((previous) => ({
                        ...previous,
                        background: { ...previous.background, color: event.target.value },
                      }))
                    }
                  />
                </label>
                {config.background.kind === 'gradient' && (
                  <label>
                    Second color
                    <input
                      type="color"
                      value={config.background.secondColor}
                      onChange={(event) =>
                        edit((previous) => ({
                          ...previous,
                          background: { ...previous.background, secondColor: event.target.value },
                        }))
                      }
                    />
                  </label>
                )}
                <label>
                  Avatar frame
                  <select
                    value={config.avatarFrame}
                    onChange={(event) =>
                      edit((previous) => ({
                        ...previous,
                        avatarFrame: event.target.value as SpaceConfig['avatarFrame'],
                      }))
                    }
                  >
                    <option value="none">None</option>
                    <option value="ring">Color ring</option>
                    <option value="stars">Starlight</option>
                    <option value="stamp">Postage stamp</option>
                  </select>
                </label>
                <p>
                  Text stays readable on every theme. Your name, bio, and avatar are managed in your
                  profile.
                </p>
              </section>
              <section className="space-editor-group">
                <h2>03 / Arrange your sections</h2>
                <p>
                  Use the arrows to move sections. Hidden sections stay hidden in standard
                  appearance too.
                </p>
                {config.sections.map((section, index) => (
                  <div className="space-control-row" key={section.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={section.visible}
                        onChange={(event) =>
                          edit((previous) => ({
                            ...previous,
                            sections: previous.sections.map((s) =>
                              s.id === section.id ? { ...s, visible: event.target.checked } : s
                            ),
                          }))
                        }
                      />
                      {section.id === 'about'
                        ? 'About me'
                        : section.id === 'photos'
                          ? 'Photo wall'
                          : 'Posts'}
                    </label>
                    <div className="flex gap-1">
                      <button
                        aria-label={`Move ${section.id} up`}
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp size={16} />
                      </button>
                      <button
                        aria-label={`Move ${section.id} down`}
                        disabled={index === config.sections.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown size={16} />
                      </button>
                    </div>
                  </div>
                ))}
                <details className="mt-4">
                  <summary>Feature up to six public posts</summary>
                  {posts.length === 0 ? (
                    <p>Create a public post to feature it here.</p>
                  ) : (
                    posts.map((post) => (
                      <label key={post.id}>
                        <input
                          type="checkbox"
                          checked={config.featuredPostIds.includes(post.id)}
                          disabled={
                            !config.featuredPostIds.includes(post.id) &&
                            config.featuredPostIds.length >= 6
                          }
                          onChange={(event) =>
                            edit((previous) => ({
                              ...previous,
                              featuredPostIds: event.target.checked
                                ? [...previous.featuredPostIds, post.id]
                                : previous.featuredPostIds.filter((id) => id !== post.id),
                            }))
                          }
                        />
                        {post.caption || 'Untitled post'}
                      </label>
                    ))
                  )}
                </details>
              </section>
              <section className="space-editor-group">
                <h2>04 / Make it yours</h2>
                <p>
                  Choose images for your cover, background, and photo wall. Uploads remain private
                  until you publish them.
                </p>
                {uploads ? (
                  <label>
                    Add an image
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="block w-full mt-3 text-sm"
                      onChange={(event) => {
                        void upload(event.target.files?.[0]);
                        event.target.value = '';
                      }}
                    />
                    <small>JPEG, PNG, or WebP · up to 8 MB · no animation</small>
                  </label>
                ) : (
                  <p className="space-editor-notice">
                    Image uploads are not available yet. You can still personalize your theme,
                    colors, and layout.
                  </p>
                )}
                <div className="flex flex-wrap gap-2 mt-3">
                  <button
                    disabled={!config.coverMediaId}
                    onClick={() => edit((previous) => ({ ...previous, coverMediaId: null }))}
                  >
                    Remove cover
                  </button>
                  <button
                    disabled={!config.background.mediaId}
                    onClick={() =>
                      edit((previous) => ({
                        ...previous,
                        background: { ...previous.background, mediaId: null, kind: 'solid' },
                      }))
                    }
                  >
                    Remove background image
                  </button>
                </div>
                <div className="space-library">
                  {media
                    .filter((item) => item.status === 'READY')
                    .map((item, index) => (
                      <div className="space-library-card" key={item.id}>
                        <SpaceImage id={item.id} alt={`Library image ${index + 1}`} />
                        <button
                          aria-pressed={config.coverMediaId === item.id}
                          onClick={() =>
                            edit((previous) => ({ ...previous, coverMediaId: item.id }))
                          }
                        >
                          Use as cover
                        </button>
                        <button
                          aria-pressed={config.background.mediaId === item.id}
                          onClick={() =>
                            edit((previous) => ({
                              ...previous,
                              background: {
                                ...previous.background,
                                kind: 'image',
                                mediaId: item.id,
                              },
                            }))
                          }
                        >
                          Use as background
                        </button>
                        <label>
                          <input
                            type="checkbox"
                            checked={config.galleryMediaIds.includes(item.id)}
                            disabled={
                              !config.galleryMediaIds.includes(item.id) &&
                              config.galleryMediaIds.length >= 12
                            }
                            onChange={(event) =>
                              edit((previous) => ({
                                ...previous,
                                galleryMediaIds: event.target.checked
                                  ? [...previous.galleryMediaIds, item.id]
                                  : previous.galleryMediaIds.filter((id) => id !== item.id),
                              }))
                            }
                          />
                          Photo wall
                        </label>
                        <button
                          onClick={() => void remove(item.id)}
                          aria-label={`Delete library image ${index + 1}`}
                        >
                          Delete image everywhere
                        </button>
                      </div>
                    ))}
                </div>
                {media.some((item) => item.status === 'PROCESSING' || item.status === 'FAILED') && (
                  <p role="status">
                    Some uploads are processing or failed. Only ready images can be used.
                  </p>
                )}
              </section>
              <section className="space-editor-group">
                <h2>Publish & restore</h2>
                <p>
                  Your Space changes appearance only. Your privacy, blocking, and post audience
                  settings stay the same.
                </p>
                {space.publishedRevisionId && (
                  <button
                    className="mt-3"
                    onClick={() =>
                      void action(async () => {
                        const result = await spaceApi.enabled(version.current, !space.enabled);
                        accept(result.space);
                        setNotice(
                          result.space.enabled
                            ? 'Your published Space is enabled.'
                            : 'Standard profile restored. Your drafts and published versions are kept.'
                        );
                      })
                    }
                  >
                    {space.enabled ? 'Use standard profile' : 'Enable published Space'}
                  </button>
                )}
                <details className="mt-5">
                  <summary>
                    Published versions ({revisions.length}
                    {nextRevision ? '+' : ''})
                  </summary>
                  <p>
                    Restore loads an old version into your draft. Review it before publishing again.
                    Deleted images and unavailable posts are removed.
                  </p>
                  {revisions.map((revision) => (
                    <div key={revision.id} className="space-control-row">
                      <span>
                        Version {revision.number}
                        <small className="block">
                          {new Date(revision.publishedAt).toLocaleString()}
                        </small>
                      </span>
                      <button
                        onClick={() =>
                          void action(async () => {
                            const result = await spaceApi.restore(version.current, revision.id);
                            accept(result.space);
                            setNotice(
                              `Version ${revision.number} restored to draft.${result.removed ? ` ${result.removed} unavailable items removed.` : ''} Preview, then publish when ready.`
                            );
                          })
                        }
                      >
                        Restore to draft
                      </button>
                    </div>
                  ))}
                  {nextRevision && (
                    <button
                      onClick={() =>
                        void action(async () => {
                          const result = await spaceApi.revisions(nextRevision);
                          setRevisions((previous) => [...previous, ...result.revisions]);
                          setNextRevision(result.next);
                        })
                      }
                    >
                      Older versions
                    </button>
                  )}
                </details>
              </section>
            </fieldset>
          </div>
          <div className="space-preview-shell" id="space-preview">
            <div className="space-preview-label">
              <span>
                Live preview
                {profile.isVerified && (
                  <BadgeCheck className="inline ml-2" aria-label="Verified profile" size={18} />
                )}
              </span>
              <button aria-pressed={standard} onClick={() => setStandard((value) => !value)}>
                {standard ? 'Standard appearance' : 'Custom appearance'}
              </button>
              <a href="#space-controls" className="space-button">
                Edit appearance
              </a>
            </div>
            <ProfileSpaceRenderer
              config={config}
              profile={profile}
              posts={posts}
              standard={standard}
            />
            <div className="space-preview-label">
              <button className="space-primary" disabled={busy || conflict} onClick={publish}>
                {busy
                  ? 'Working…'
                  : space.enabled
                    ? 'Publish changes'
                    : 'Publish & enable Your Space'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
