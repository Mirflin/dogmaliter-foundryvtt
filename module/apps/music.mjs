/**
 * The GM panel's Music page: Foundry's playlists, managed in one place.
 *
 *   Now playing  every track playing, in any playlist, with its time; pause,
 *                stop, stop everything.
 *   Library      playlist folders (as deep as Foundry allows) and playlists:
 *                new folder / subfolder / playlist, rename in place, delete,
 *                collapse; drag a playlist onto a folder (or the library's
 *                head: out of folders); import a server folder as a new
 *                playlist. A search looks through folders, playlists and
 *                tracks.
 *   Playlist     the one picked: name, mode, channel, order (by name / by
 *                hand), fade, its folder; play all / stop. Tracks: upload
 *                audio files (the button, or dropped from the computer onto
 *                the page - they go to worlds/<world>/music/<playlist id>),
 *                add a file or a whole folder from the server. Each track:
 *                play / pause, stop, layer (play it on top of what this
 *                playlist already plays - Shift+play does the same), listen
 *                alone (only the GM hears it),
 *                loop, volume, rename, delete; drag to reorder (the playlist
 *                turns to "by hand") or onto another playlist in the library
 *                to move it there.
 *
 * Any number of tracks play at once: playlists never stop each other, and
 * a layered track keeps the others of its own playlist going. When one of
 * several tracks of a "one by one" / "shuffle" playlist ends, only it stops
 * (registerMusic) - Foundry would move on and cut the rest.
 *
 * Everything is Foundry's own Playlist / PlaylistSound / Folder documents,
 * so the Playlists sidebar shows the same and players hear what they would.
 * One MusicPage per GM panel (module/apps/gm-panel.mjs) keeps what is picked
 * and collapsed; the panel redraws on the playlist hooks.
 */

import { confirm } from '../helpers/dialogs.mjs';

const t = (key, data) => (data ? game.i18n.format(key, data) : game.i18n.localize(key));

const AudioHelper = () => foundry.audio.AudioHelper;
const FilePickerImpl = () => foundry.applications?.apps?.FilePicker?.implementation ?? globalThis.FilePicker;
const AUDIO_EXTENSIONS = () => Object.keys(CONST.AUDIO_FILE_EXTENSIONS).map((ext) => `.${ext}`);

/** The playlist modes, in the select's order. */
const MODES = [
  { key: 'SEQUENTIAL', label: 'DOGMALITER.Music.ModeSequential', icon: 'fa-solid fa-arrow-right' },
  { key: 'SHUFFLE', label: 'DOGMALITER.Music.ModeShuffle', icon: 'fa-solid fa-shuffle' },
  { key: 'SIMULTANEOUS', label: 'DOGMALITER.Music.ModeSimultaneous', icon: 'fa-solid fa-layer-group' },
  { key: 'DISABLED', label: 'DOGMALITER.Music.ModeSoundboard', icon: 'fa-solid fa-table-cells' },
];

/** The actions the page's buttons call (`data-action`), each a method below. */
export const MUSIC_ACTIONS = [
  'musicSelect', 'musicFolderToggle', 'musicFolderCreate', 'musicFolderDelete',
  'musicPlaylistCreate', 'musicPlaylistDelete', 'musicPlaylistPlay', 'musicImportFolder',
  'musicAddServerFolder', 'musicAddServerFile', 'musicUploadPick',
  'musicTrackPlay', 'musicTrackLayer', 'musicTrackStop', 'musicTrackRepeat', 'musicTrackDelete', 'musicTrackPreview',
  'musicStopAll',
];

/** Playlists whose Play swaps the track: the others of it stop. */
const oneAtATime = (playlist) => [CONST.PLAYLIST_MODES.SEQUENTIAL, CONST.PLAYLIST_MODES.SHUFFLE].includes(playlist.mode);

/** Start a track on top of whatever plays, in its playlist too. */
function layer(sound) {
  return sound.parent.update({ playing: true, sounds: [{ _id: sound.id, playing: true }] });
}

/**
 * A layered track that ends stops alone: in a "one by one" / "shuffle"
 * playlist Foundry would go to the next track and stop every other one.
 * With nothing else of the playlist playing it goes on as usual.
 */
export function registerMusic() {
  const proto = CONFIG.Playlist.documentClass.prototype;
  const original = proto._onSoundEnd;
  proto._onSoundEnd = async function (sound) {
    if (oneAtATime(this) && this.sounds.some((s) => s !== sound && s.playing)) {
      return this.update({ sounds: [{ _id: sound.id, playing: false, pausedTime: null }] });
    }
    return original.call(this, sound);
  };
}

/** "1:05", "12:40", "1:02:03". */
function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const s = Math.floor(seconds % 60).toString().padStart(2, '0');
  const m = Math.floor(seconds / 60) % 60;
  const h = Math.floor(seconds / 3600);
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** A file path's last part, readable. */
function fileName(path) {
  const last = String(path ?? '').split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** A playlist's tracks in the order it plays them in its list. */
function tracksOf(playlist) {
  const manual = playlist.sorting === CONST.PLAYLIST_SORT_MODES.MANUAL;
  return playlist.sounds.contents.sort((a, b) => (manual ? (a.sort ?? 0) - (b.sort ?? 0) : 0) || a.name.localeCompare(b.name));
}

const byOrder = (a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.name.localeCompare(b.name);

export class MusicPage {
  constructor(app) {
    this.app = app;
  }

  /** The playlist picked (its id). */
  playlistId = null;

  /** Folders shut in the library. */
  collapsed = new Set();

  /** The track the GM listens to alone: {soundId, sound}. */
  preview = null;

  /** What is being dragged: {type: 'playlist' | 'track', id, playlistId}. */
  dragged = null;

  #ticker = null;

  get playlist() {
    return game.playlists.get(this.playlistId) ?? null;
  }

  /* -------------------------------------------- */
  /*  Context                                     */
  /* -------------------------------------------- */

  context() {
    const selected = this.playlist ?? null;
    const modeOf = (playlist) => MODES.find((m) => CONST.PLAYLIST_MODES[m.key] === playlist.mode) ?? MODES[0];
    const playlistRow = (playlist) => ({
      id: playlist.id,
      name: playlist.name,
      count: playlist.sounds.size,
      playing: playlist.playing,
      selected: playlist.id === selected?.id,
      modeIcon: modeOf(playlist).icon,
      modeLabel: modeOf(playlist).label,
      search: [playlist.name, ...playlist.sounds.map((s) => s.name)].join(' '),
    });
    const folders = game.folders.filter((folder) => folder.type === 'Playlist');
    const build = (parentId, depth) => folders
      .filter((folder) => (folder.folder?.id ?? null) === parentId)
      .sort(byOrder)
      .map((folder) => {
        const children = build(folder.id, depth + 1);
        const playlists = game.playlists.filter((p) => p.folder?.id === folder.id).sort(byOrder).map(playlistRow);
        const count = playlists.length + children.reduce((sum, child) => sum + child.count, 0);
        return {
          id: folder.id,
          name: folder.name,
          color: folder.color?.css ?? folder.color ?? '',
          depth,
          children,
          playlists,
          count,
          collapsed: this.collapsed.has(folder.id),
          canNest: depth + 1 < (CONST.FOLDER_MAX_DEPTH ?? 4),
          search: [folder.name, ...children.map((c) => c.search), ...playlists.map((p) => p.search)].join(' '),
        };
      });
    const tree = build(null, 0);
    const loose = game.playlists.filter((p) => !p.folder).sort(byOrder).map(playlistRow);

    const nowPlaying = game.playlists.contents.flatMap((playlist) => playlist.sounds
      .filter((sound) => sound.playing)
      .map((sound) => ({ playlistId: playlist.id, soundId: sound.id, name: sound.name, playlist: playlist.name, repeat: sound.repeat })));

    let detail = null;
    if (selected) {
      const folderChoices = [{ id: '', label: t('DOGMALITER.Music.NoFolder') }];
      const addFolders = (list, prefix) => {
        for (const folder of list) {
          folderChoices.push({ id: folder.id, label: `${prefix}${folder.name}`, selected: selected.folder?.id === folder.id });
          addFolders(folder.children, `${prefix}— `);
        }
      };
      addFolders(tree, '');
      detail = {
        id: selected.id,
        name: selected.name,
        playing: selected.playing,
        fade: selected.fade ?? '',
        modes: MODES.map((m) => ({ value: CONST.PLAYLIST_MODES[m.key], label: m.label, selected: selected.mode === CONST.PLAYLIST_MODES[m.key] })),
        channels: Object.entries(CONST.AUDIO_CHANNELS).map(([value, label]) => ({ value, label, selected: selected.channel === value })),
        sortings: [
          { value: CONST.PLAYLIST_SORT_MODES.ALPHABETICAL, label: 'DOGMALITER.Music.SortName', selected: selected.sorting === CONST.PLAYLIST_SORT_MODES.ALPHABETICAL },
          { value: CONST.PLAYLIST_SORT_MODES.MANUAL, label: 'DOGMALITER.Music.SortManual', selected: selected.sorting === CONST.PLAYLIST_SORT_MODES.MANUAL },
        ],
        manual: selected.sorting === CONST.PLAYLIST_SORT_MODES.MANUAL,
        folderChoices,
        uploadDir: this.uploadDir(selected),
        tracks: tracksOf(selected).map((sound) => ({
          id: sound.id,
          name: sound.name,
          file: fileName(sound.path),
          path: sound.path,
          playing: sound.playing,
          paused: !sound.playing && !!sound.pausedTime,
          // Play would stop the playlist's other tracks: offer layering.
          layerable: !sound.playing && oneAtATime(selected) && selected.sounds.some((s) => s.playing),
          repeat: sound.repeat,
          volume: AudioHelper().volumeToInput(sound.volume ?? 0.5),
          volumePct: Math.round(AudioHelper().volumeToInput(sound.volume ?? 0.5) * 100),
          previewing: this.preview?.soundId === sound.id,
          search: `${sound.name} ${fileName(sound.path)}`,
        })),
      };
    }
    return {
      music: {
        tree,
        loose,
        empty: !tree.length && !loose.length,
        nowPlaying,
        layered: nowPlaying.length > 1,
        detail,
        playlistCount: game.playlists.size,
        canUpload: game.user.can?.('FILES_UPLOAD') ?? game.user.isGM,
      },
    };
  }

  /** Where a playlist's uploads go. */
  uploadDir(playlist) {
    return `worlds/${game.world.id}/music/${playlist.id}`;
  }

  /* -------------------------------------------- */
  /*  Listeners                                   */
  /* -------------------------------------------- */

  /** Call once, with the panel's element: dragging, files dropped, the time ticking. */
  attach(element) {
    element.addEventListener('dragstart', (event) => this.#onDragStart(event));
    element.addEventListener('dragover', (event) => this.#onDragOver(event));
    element.addEventListener('dragleave', (event) => event.target.closest?.('.is-drop-target')?.classList.remove('is-drop-target'));
    element.addEventListener('drop', (event) => this.#onDrop(event));
    element.addEventListener('dragend', () => {
      this.dragged = null;
      for (const el of element.querySelectorAll('.is-drop-target')) el.classList.remove('is-drop-target');
    });
    this.#ticker ??= setInterval(() => this.#tick(), 1000);
  }

  /** Call when the panel closes. */
  detach() {
    clearInterval(this.#ticker);
    this.#ticker = null;
    this.#stopPreview();
  }

  /** The time of every playing track shown. */
  #tick() {
    const root = this.app.element;
    if (!this.app.rendered || this.app.page !== 'music' || !root) return;
    for (const el of root.querySelectorAll('[data-music-time]')) {
      const [playlistId, soundId] = el.dataset.musicTime.split('.');
      const sound = game.playlists.get(playlistId)?.sounds.get(soundId)?.sound;
      const now = sound?.currentTime;
      const length = sound?.duration;
      el.textContent = Number.isFinite(now) ? `${clock(now)}${Number.isFinite(length) ? ` / ${clock(length)}` : ''}` : '';
      const bar = el.closest('[data-music-row]')?.querySelector('.dl-mus-progress > span');
      if (bar) bar.style.width = Number.isFinite(now) && length > 0 ? `${Math.min(100, (now / length) * 100)}%` : '0%';
    }
  }

  #onDragStart(event) {
    const row = event.target.closest?.('[data-music-drag]');
    if (!row) return;
    this.dragged = { type: row.dataset.musicDrag, id: row.dataset.id, playlistId: row.dataset.playlistId ?? null };
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', row.dataset.id);
  }

  /** Where something dragged can land: [data-music-drop] (files), folders, playlists, tracks. */
  #dropTarget(event) {
    const files = event.dataTransfer?.types?.includes('Files');
    if (files) return event.target.closest?.('[data-music-drop], .dl-mus-playlist[data-playlist-id]');
    if (!this.dragged) return null;
    if (this.dragged.type === 'playlist') return event.target.closest?.('.dl-mus-folder-head, [data-music-root]');
    if (this.dragged.type === 'track') return event.target.closest?.('.dl-mus-track, .dl-mus-playlist[data-playlist-id]');
    return null;
  }

  #onDragOver(event) {
    const target = this.#dropTarget(event);
    if (!target) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = event.dataTransfer.types.includes('Files') ? 'copy' : 'move';
    for (const el of this.app.element.querySelectorAll('.is-drop-target')) if (el !== target) el.classList.remove('is-drop-target');
    target.classList.add('is-drop-target');
  }

  async #onDrop(event) {
    const target = this.#dropTarget(event);
    if (!target) return;
    event.preventDefault();
    target.classList.remove('is-drop-target');
    const dragged = this.dragged;
    this.dragged = null;
    // Files from the computer: into the playlist they fell on, or the one picked.
    if (event.dataTransfer.files?.length) {
      const playlist = game.playlists.get(target.dataset.playlistId) ?? this.playlist;
      if (!playlist) return ui.notifications.warn(t('DOGMALITER.Music.PickPlaylist'));
      return this.upload(playlist, [...event.dataTransfer.files]);
    }
    if (!dragged) return;
    // A playlist onto a folder (or the library's head: out of folders).
    if (dragged.type === 'playlist') {
      const folderId = target.closest('[data-folder-id]')?.dataset.folderId ?? null;
      return game.playlists.get(dragged.id)?.update({ folder: target.matches('[data-music-root]') ? null : folderId });
    }
    // A track: before / after another one of its playlist, or into another playlist.
    const from = game.playlists.get(dragged.playlistId);
    const sound = from?.sounds.get(dragged.id);
    if (!sound) return;
    if (target.matches('.dl-mus-playlist')) {
      const to = game.playlists.get(target.dataset.playlistId);
      if (to && to !== from) await this.moveTrack(sound, to);
      return;
    }
    const other = from.sounds.get(target.dataset.id);
    if (!other || other === sound) return;
    const box = target.getBoundingClientRect();
    await this.reorder(from, sound, other, event.clientY > box.top + box.height / 2);
  }

  /* -------------------------------------------- */
  /*  Doing things                                */
  /* -------------------------------------------- */

  /** Upload files into a playlist: each audio file becomes a track. */
  async upload(playlist, files) {
    const audio = files.filter((file) => AudioHelper().hasAudioExtension(file.name));
    if (!audio.length) return ui.notifications.warn(t('DOGMALITER.Music.NoAudio'));
    const dir = this.uploadDir(playlist);
    await this.#ensureDir(dir);
    const Picker = FilePickerImpl();
    const paths = [];
    ui.notifications.info(t('DOGMALITER.Music.Uploading', { count: audio.length }));
    for (const file of audio) {
      try {
        const result = await Picker.upload('data', dir, file, {}, { notify: false });
        if (result?.path) paths.push(result.path);
      } catch (error) {
        console.error('DogmaLiter | music upload', file.name, error);
      }
    }
    const created = await this.addPaths(playlist, paths);
    ui.notifications.info(t('DOGMALITER.Music.Uploaded', { count: created.length, name: playlist.name }));
    this.playlistId = playlist.id;
    return created;
  }

  /** worlds/<world>/music/<id>, made a folder at a time (they may be there already). */
  async #ensureDir(dir) {
    const Picker = FilePickerImpl();
    const parts = dir.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const path = parts.slice(0, i).join('/');
      if (i < 3) continue; // worlds/<world> is there
      try {
        await Picker.createDirectory('data', path, {});
      } catch (error) {
        if (!/EEXIST|exists/i.test(error.message)) console.warn('DogmaLiter | music folder', path, error.message);
      }
    }
  }

  /** Tracks for these file paths (not those the playlist has already). */
  async addPaths(playlist, paths) {
    const have = new Set(playlist.sounds.map((sound) => sound.path));
    let sort = Math.max(0, ...playlist.sounds.map((s) => s.sort ?? 0));
    const data = paths
      .filter((path) => AudioHelper().hasAudioExtension(path) && !have.has(path))
      .map((path) => ({ path, name: AudioHelper().getDefaultSoundName(path), sort: (sort += CONST.SORT_INTEGER_DENSITY ?? 100000) }));
    if (!data.length) return [];
    return playlist.createEmbeddedDocuments('PlaylistSound', data);
  }

  /** Every audio file of a server folder: [paths]. */
  async #browseFolder(source, path) {
    const result = await FilePickerImpl().browse(source, path, { extensions: AUDIO_EXTENSIONS() });
    return result?.files ?? [];
  }

  /** Foundry's file picker for a folder or a file: resolves with {path, source} or null. */
  #pick(type) {
    return new Promise((resolve) => {
      const Picker = FilePickerImpl();
      let done = false;
      const picker = new Picker({
        type,
        callback: (path, app) => {
          done = true;
          resolve({ path, source: app?.activeSource ?? picker.activeSource ?? 'data' });
        },
      });
      picker.render(true);
      // Closed without a choice.
      const close = picker.close.bind(picker);
      picker.close = async (...args) => {
        const result = await close(...args);
        if (!done) resolve(null);
        return result;
      };
    });
  }

  /** Move a track into another playlist (a copy there, the original gone). */
  async moveTrack(sound, to) {
    const data = sound.toObject();
    delete data._id;
    data.playing = false;
    data.pausedTime = null;
    data.sort = Math.max(0, ...to.sounds.map((s) => s.sort ?? 0)) + (CONST.SORT_INTEGER_DENSITY ?? 100000);
    await to.createEmbeddedDocuments('PlaylistSound', [data]);
    await sound.delete();
    ui.notifications.info(t('DOGMALITER.Music.Moved', { name: sound.name, to: to.name }));
  }

  /** Put a track before / after another; the playlist goes to "by hand". */
  async reorder(playlist, sound, other, after) {
    const ids = tracksOf(playlist).map((s) => s.id).filter((id) => id !== sound.id);
    ids.splice(ids.indexOf(other.id) + (after ? 1 : 0), 0, sound.id);
    const density = CONST.SORT_INTEGER_DENSITY ?? 100000;
    await playlist.update({
      sorting: CONST.PLAYLIST_SORT_MODES.MANUAL,
      sounds: ids.map((id, i) => ({ _id: id, sort: (i + 1) * density })),
    });
  }

  #stopPreview() {
    try {
      this.preview?.sound?.stop?.();
    } catch {
      // Already stopped.
    }
    this.preview = null;
  }

  /* -------------------------------------------- */
  /*  Fields                                      */
  /* -------------------------------------------- */

  /** A `data-change` of the page changed. */
  async change(input) {
    const playlist = game.playlists.get(input.closest('[data-playlist-id]')?.dataset.playlistId) ?? this.playlist;
    const sound = playlist?.sounds.get(input.closest('[data-sound-id]')?.dataset.soundId);
    const value = input.value;
    switch (input.dataset.change) {
      case 'musicPlaylistName':
        if (value.trim()) return playlist?.update({ name: value.trim() });
        return this.app.refresh();
      case 'musicMode':
        return playlist?.update({ mode: Number(value) });
      case 'musicChannel':
        return playlist?.update({ channel: value });
      case 'musicSorting':
        return playlist?.update({ sorting: value });
      case 'musicFade': {
        const fade = Math.max(0, Math.round(Number(value) || 0));
        return playlist?.update({ fade: fade || null });
      }
      case 'musicFolder':
        return playlist?.update({ folder: value || null });
      case 'musicFolderName': {
        const folder = game.folders.get(input.closest('[data-folder-id]')?.dataset.folderId);
        if (value.trim()) return folder?.update({ name: value.trim() });
        return this.app.refresh();
      }
      case 'musicTrackName':
        if (value.trim()) return sound?.update({ name: value.trim() });
        return this.app.refresh();
      case 'musicTrackVolume': {
        const volume = AudioHelper().inputToVolume(Number(value));
        if (this.preview?.soundId === sound?.id) this.preview.sound.volume = volume;
        return sound?.update({ volume });
      }
      case 'musicUpload': {
        const files = [...(input.files ?? [])];
        input.value = '';
        if (playlist && files.length) return this.upload(playlist, files);
        return;
      }
    }
  }

  /* -------------------------------------------- */
  /*  Actions                                     */
  /* -------------------------------------------- */

  /** Run an action: `this` of the panel's action is the panel. */
  act(name, event, target) {
    return this[name]?.(event, target);
  }

  #playlistOf(target) {
    return game.playlists.get(target.closest('[data-playlist-id]')?.dataset.playlistId) ?? this.playlist;
  }

  #soundOf(target) {
    return this.#playlistOf(target)?.sounds.get(target.closest('[data-sound-id]')?.dataset.soundId) ?? null;
  }

  musicSelect(event, target) {
    this.playlistId = target.closest('[data-playlist-id]')?.dataset.playlistId ?? null;
    this.app.render({ parts: ['music'] });
  }

  musicFolderToggle(event, target) {
    const id = target.closest('[data-folder-id]')?.dataset.folderId;
    if (!id) return;
    if (this.collapsed.has(id)) this.collapsed.delete(id);
    else this.collapsed.add(id);
    this.app.render({ parts: ['music'] });
  }

  async musicFolderCreate(event, target) {
    const parent = target.closest('[data-folder-id]')?.dataset.folderId ?? null;
    const FolderCls = getDocumentClass('Folder');
    await FolderCls.create({ name: t('DOGMALITER.Music.NewFolder'), type: 'Playlist', folder: parent, sorting: 'a' });
    if (parent) this.collapsed.delete(parent);
  }

  async musicFolderDelete(event, target) {
    const folder = game.folders.get(target.closest('[data-folder-id]')?.dataset.folderId);
    if (!folder) return;
    const ok = await confirm({
      window: { title: t('DOGMALITER.Music.FolderDelete'), icon: 'fa-solid fa-folder-minus' },
      content: `<p>${t('DOGMALITER.Music.FolderDeleteConfirm', { name: foundry.utils.escapeHTML?.(folder.name) ?? folder.name })}</p>`,
    });
    if (ok) await folder.delete({ deleteSubfolders: false, deleteContents: false });
  }

  async musicPlaylistCreate(event, target) {
    const folder = target.closest('[data-folder-id]')?.dataset.folderId ?? null;
    const PlaylistCls = getDocumentClass('Playlist');
    const playlist = await PlaylistCls.create({ name: t('DOGMALITER.Music.NewPlaylist'), folder, channel: 'music' });
    if (folder) this.collapsed.delete(folder);
    this.playlistId = playlist?.id ?? this.playlistId;
    this.app.render({ parts: ['music', 'nav'] });
  }

  async musicPlaylistDelete(event, target) {
    const playlist = this.#playlistOf(target);
    if (!playlist) return;
    const ok = await confirm({
      window: { title: t('DOGMALITER.Music.PlaylistDelete'), icon: 'fa-solid fa-trash' },
      content: `<p>${t('DOGMALITER.Music.PlaylistDeleteConfirm', { name: foundry.utils.escapeHTML?.(playlist.name) ?? playlist.name, count: playlist.sounds.size })}</p>`,
    });
    if (!ok) return;
    if (this.playlistId === playlist.id) this.playlistId = null;
    await playlist.delete();
  }

  /** Play the whole playlist, or stop it. */
  musicPlaylistPlay(event, target) {
    const playlist = this.#playlistOf(target);
    if (!playlist) return;
    if (playlist.playing) return playlist.stopAll();
    if (!playlist.sounds.size) return ui.notifications.warn(t('DOGMALITER.Music.NoTracks'));
    return playlist.playAll();
  }

  /** A server folder becomes a new playlist (named after it, in the folder clicked). */
  async musicImportFolder(event, target) {
    const picked = await this.#pick('folder');
    if (!picked?.path) return;
    const paths = await this.#browseFolder(picked.source, picked.path);
    if (!paths.length) return ui.notifications.warn(t('DOGMALITER.Music.FolderEmpty', { path: picked.path }));
    const PlaylistCls = getDocumentClass('Playlist');
    const name = fileName(picked.path.replace(/\/$/, '')) || t('DOGMALITER.Music.NewPlaylist');
    const folder = target.closest('[data-folder-id]')?.dataset.folderId ?? null;
    const playlist = await PlaylistCls.create({ name, folder, channel: 'music' });
    const created = await this.addPaths(playlist, paths);
    this.playlistId = playlist.id;
    ui.notifications.info(t('DOGMALITER.Music.Imported', { count: created.length, name }));
    this.app.render({ parts: ['music', 'nav'] });
  }

  async musicAddServerFolder(event, target) {
    const playlist = this.#playlistOf(target);
    if (!playlist) return;
    const picked = await this.#pick('folder');
    if (!picked?.path) return;
    const paths = await this.#browseFolder(picked.source, picked.path);
    const created = await this.addPaths(playlist, paths);
    if (!created.length) return ui.notifications.warn(t('DOGMALITER.Music.FolderEmpty', { path: picked.path }));
    ui.notifications.info(t('DOGMALITER.Music.Imported', { count: created.length, name: playlist.name }));
  }

  async musicAddServerFile(event, target) {
    const playlist = this.#playlistOf(target);
    if (!playlist) return;
    const picked = await this.#pick('audio');
    if (picked?.path) await this.addPaths(playlist, [picked.path]);
  }

  /** The upload button opens the hidden file field. */
  musicUploadPick(event, target) {
    target.closest('[data-music-drop]')?.querySelector('input[type="file"]')?.click();
  }

  /**
   * Play a track; playing: pause it (it goes on from there). Other
   * playlists play on; in a "one by one" / "shuffle" playlist it takes the
   * place of the track playing there - with Shift it plays on top.
   */
  async musicTrackPlay(event, target) {
    const sound = this.#soundOf(target);
    if (!sound) return;
    if (sound.playing) return sound.update({ playing: false, pausedTime: sound.sound?.currentTime ?? null });
    if (event?.shiftKey) return layer(sound);
    return sound.parent.playSound(sound);
  }

  /** Play a track on top of the ones its playlist already plays. */
  musicTrackLayer(event, target) {
    const sound = this.#soundOf(target);
    if (sound && !sound.playing) return layer(sound);
  }

  musicTrackStop(event, target) {
    const sound = this.#soundOf(target);
    if (sound) return sound.parent.stopSound(sound);
  }

  musicTrackRepeat(event, target) {
    const sound = this.#soundOf(target);
    if (sound) return sound.update({ repeat: !sound.repeat });
  }

  async musicTrackDelete(event, target) {
    const sound = this.#soundOf(target);
    if (!sound) return;
    if (this.preview?.soundId === sound.id) this.#stopPreview();
    await sound.delete();
  }

  /** Listen to a track alone - only this GM hears it; again: stop. */
  async musicTrackPreview(event, target) {
    const sound = this.#soundOf(target);
    if (!sound) return;
    const same = this.preview?.soundId === sound.id;
    this.#stopPreview();
    if (!same) {
      const context = game.audio.interface ?? game.audio.music;
      const playing = await game.audio.play(sound.path, { context, volume: sound.volume ?? 0.5 });
      this.preview = { soundId: sound.id, sound: playing };
      playing?.addEventListener?.('end', () => {
        if (this.preview?.sound === playing) {
          this.preview = null;
          this.app.render({ parts: ['music'] });
        }
      });
    }
    this.app.render({ parts: ['music'] });
  }

  async musicStopAll() {
    this.#stopPreview();
    for (const playlist of game.playlists.filter((p) => p.playing || p.sounds.some((s) => s.playing))) await playlist.stopAll();
  }
}
