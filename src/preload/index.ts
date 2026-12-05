/** Cầu nối an toàn: chỉ lộ các hàm trong StudioApi cho renderer qua window.studio */
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { JobState } from '@shared/templates/job'
import { IPC, type EyeProgress, type MusicDownload, type ProxyEvent, type ProgressEvent, type RasterJob, type StudioApi, type UpdateStatus, type WhisperInstallEvent } from '@shared/ipc'

const inv =
  <A extends unknown[], R>(ch: string) =>
  (...args: A): Promise<R> =>
    ipcRenderer.invoke(ch, ...args) as Promise<R>

function sub<T>(ch: string): (cb: (v: T) => void) => () => void {
  return (cb) => {
    const h = (_e: unknown, v: T): void => cb(v)
    ipcRenderer.on(ch, h)
    return () => ipcRenderer.removeListener(ch, h)
  }
}

const api: StudioApi = {
  app: {
    info: inv(IPC.appInfo),
    onOpenProject: sub<string>(IPC.appOpenProject),
    ready: () => ipcRenderer.send(IPC.appReady),
    setDirty: (state) => ipcRenderer.send(IPC.appSetDirty, state),
    onSaveAndClose: sub<void>(IPC.appSaveAndClose) as (cb: () => void) => () => void,
    closeNow: () => ipcRenderer.send(IPC.appCloseNow),
    openLogs: inv(IPC.appOpenLogs),
    logError: (text) => ipcRenderer.send(IPC.appLogError, String(text).slice(0, 4000)),
  },
  update: {
    status: inv(IPC.updateStatus),
    check: inv(IPC.updateCheck),
    install: inv(IPC.updateInstall),
    openDownload: inv(IPC.updateOpenDownload),
    onStatus: sub<UpdateStatus>(IPC.updateEvent),
  },
  dialog: {
    openFiles: inv(IPC.openFiles),
    openFolder: inv(IPC.openFolder),
    saveFile: inv(IPC.saveFile),
  },
  media: {
    probe: inv(IPC.probe),
    scan: inv(IPC.scan),
    thumbnail: inv(IPC.thumbnail),
    waveform: inv(IPC.waveform),
    analyzeReference: inv(IPC.analyzeReference),
    extractFrame: inv(IPC.extractFrame),
    relink: inv(IPC.relink),
    missing: inv(IPC.missing),
    beats: inv(IPC.beats),
    inspectVoice: inv(IPC.inspectVoice),
    eye: inv(IPC.mediaEye),
    findTalking: inv(IPC.findTalking),
    onEyeProgress: sub<EyeProgress>(IPC.eyeProgress),
    proxies: inv(IPC.mediaProxies),
    onProxyReady: sub<ProxyEvent>(IPC.proxyReady),
    proxyStats: inv(IPC.mediaProxyStats),
    proxyClear: inv(IPC.mediaProxyClear),
    audioFx: inv(IPC.mediaAudioFx),
    pathForFile: (file: File) => webUtils.getPathForFile(file),
  },
  project: {
    save: inv(IPC.projectSave),
    open: inv(IPC.projectOpen),
    recent: inv(IPC.projectRecent),
    resolveAssetPath: inv(IPC.resolveAssetPath),
    autosave: inv(IPC.autosave),
    recoveries: inv(IPC.recoveries),
    restore: inv(IPC.restore),
    discardRecovery: inv(IPC.discardRecovery),
    aiOriginal: inv(IPC.aiOriginal),
  },
  styles: {
    list: inv(IPC.stylesList),
    save: inv(IPC.stylesSave),
    remove: inv(IPC.stylesRemove),
    importFile: inv(IPC.stylesImport),
    exportFile: inv(IPC.stylesExport),
    versions: inv(IPC.stylesVersions),
    restore: inv(IPC.stylesRestore),
    exportBrain: inv(IPC.stylesExportBrain),
  },
  settings: {
    get: inv(IPC.settingsGet),
    update: inv(IPC.settingsUpdate),
  },
  ai: {
    autoEdit: inv(IPC.autoEdit),
    cancel: inv(IPC.aiCancel),
    regenerateVoice: inv(IPC.regenerateVoice),
    generateFootage: inv(IPC.generateFootage),
    describeMedia: inv(IPC.describeMedia),
    redoScene: inv(IPC.redoScene),
    scriptVariants: inv(IPC.scriptVariants),
    testClaude: inv(IPC.testClaude),
    copyStyle: inv(IPC.copyStyle),
    detectWhisper: inv(IPC.asrDetect),
    whisperStatus: inv(IPC.whisperStatus),
    installWhisper: inv(IPC.whisperInstall),
    cancelWhisperInstall: inv(IPC.whisperCancel),
    onWhisperInstall: sub<WhisperInstallEvent>(IPC.whisperEvent),
    openVcRedist: inv(IPC.whisperVcRedist),
    onProgress: sub<ProgressEvent>(IPC.aiProgress),
    projectScan: inv(IPC.projectScan),
    quickScript: inv(IPC.quickScript),
    createStandardProject: inv(IPC.createStandardProject),
    saveScriptTemplate: inv(IPC.saveScriptTemplate),
    brainReport: inv(IPC.brainReport),
    brainRevise: inv(IPC.brainRevise),
    brainSwapTake: inv(IPC.brainSwapTake),
    gradeAuto: inv(IPC.gradeAuto),
    gradeMatch: inv(IPC.gradeMatch),
  },
  script: {
    write: inv(IPC.scriptWrite),
    revise: inv(IPC.scriptRevise),
    open: inv(IPC.scriptOpen),
    saveXlsx: inv(IPC.scriptSaveXlsx),
    check: inv(IPC.scriptCheck),
  },
  voice: {
    options: inv(IPC.voiceOptions),
    preview: inv(IPC.voicePreview),
    manifest: inv(IPC.voiceManifest),
    generate: inv(IPC.voiceGenerate),
    elevenList: inv(IPC.voiceElevenList),
    vbeeList: inv(IPC.voiceVbeeList),
    demo: inv(IPC.voiceDemo),
    demoTraits: inv(IPC.voiceDemoTraits),
    fileTraits: inv(IPC.voiceFileTraits),
    elevenAdd: inv(IPC.voiceElevenAdd),
  },
  music: {
    openLibrary: inv(IPC.musicOpenLibrary),
    openExternal: inv(IPC.musicOpenExternal),
    checkRights: inv(IPC.musicCheckRights),
    onDownloaded: sub<MusicDownload>(IPC.musicDownloaded),
  },
  sfx: {
    ensure: inv(IPC.sfxEnsure),
    listMine: inv(IPC.sfxListMine),
    importFiles: inv(IPC.sfxImport),
    remove: inv(IPC.sfxRemove),
  },
  library: {
    list: inv(IPC.libList),
    save: inv(IPC.libSave),
    remove: inv(IPC.libRemove),
    stickerFile: inv(IPC.libStickerFile),
    customStickers: inv(IPC.libCustomStickers),
    importStickers: inv(IPC.libImportStickers),
    removeSticker: inv(IPC.libRemoveSticker),
    importFile: inv(IPC.libImportFile),
    importBrand: inv(IPC.libImportBrand),
    exportBrand: inv(IPC.libExportBrand),
    brandFromPdf: inv(IPC.libBrandFromPdf),
  },
  render: {
    exportVideo: inv(IPC.exportVideo),
    hwInfo: inv(IPC.hwInfo),
    cancel: inv(IPC.renderCancel),
    onProgress: sub<ProgressEvent>(IPC.renderProgress),
    reveal: inv(IPC.reveal),
  },
  jobs: {
    submit: inv(IPC.jobsSubmit),
    list: inv(IPC.jobsList),
    cancel: inv(IPC.jobsCancel),
    remove: inv(IPC.jobsRemove),
    onEvent: sub<JobState>(IPC.jobsEvent),
    scanSource: inv(IPC.jobsScanSource),
  },
  musicLib: {
    list: inv(IPC.musicLibList),
    setMood: inv(IPC.musicLibSetMood),
  },
  control: {
    info: inv(IPC.controlInfo),
    setEnabled: inv(IPC.controlSetEnabled),
    installClaudeDesktop: inv(IPC.controlInstall),
    uninstallClaudeDesktop: inv(IPC.controlUninstall),
  },
  raster: {
    onJob: sub<RasterJob>(IPC.rasterJob),
    done: (r) => ipcRenderer.send(IPC.rasterDone, r),
    ready: () => ipcRenderer.send(IPC.rasterReady),
  },
}

contextBridge.exposeInMainWorld('studio', api)
