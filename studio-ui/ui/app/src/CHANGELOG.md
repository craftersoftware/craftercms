# Changelog

## 5.0.0
* [Type Builder] Field variable names `toString` and `__toString` (and the other names the XML parser rewrites with a `__` prefix) cannot be siblings. Type Builder rejects that pair while editing a field and when saving the type. The move dialog omits a destination that already holds the twin. After an uncommitted rename, moving the field into a scope that holds the twin is rejected.
* [package] The npm package now has an `exports` map and ships `contract.json` (#9655). Everything that resolved before still resolves: extensionless module paths (`utils/object`), folders with an `index` (`components/DialogHeader`, `models`), modules by file name (`utils/object.js`), declaration files by file name (`models/ContentType.d.ts`) and the other files (`assets/*.svg`, `translations/*.json`, `styles/*.scss`). The plugin contract (`src/env/pluginContract.mjs`: 12 hooks, `utils/subjects`, `utils/dialogs` and `utils/definePlugin`) is listed in the map by name and described in `contract.json`, which `@craftercms/vite-plugin-studio` reads.
* [package] Stability policy for the plugin contract (#9655, decided 15 Dec 2026): stable contract exports are frozen until CrafterCMS 6.0; an entry of `pluginContract.mjs` may list `beta` exports, which may change within CrafterCMS 5.x with a changelog note and graduate to stable by CrafterCMS 6.0. `contract.json` carries them (`beta`), the package ships a generated `CONTRACT.md` table (since version, beta marked), and `@craftercms/vite-plugin-studio` warns once per export when a plugin imports one (it never fails the build). Initial beta list: `openContentForm` and `ContentFormError` of `utils/dialogs` (tagged `@beta`). Breaking changes to the contract are marked **BREAKING** here.
* [package] The published typings declare `window.craftercms` (and the `craftercms` global) from the type the global is built from, `CrafterCMSGlobal`, now also exported from the package root; no more `@ts-ignore` in plugins. A plugin that only imports deep paths adds `/// <reference types="@craftercms/studio-ui" />`.
* [utils/deprecated] New `deprecated(name, { since, removedIn, alternative, hint? })`: one uniform `console.warn` per name per page session for plugin-facing APIs scheduled for removal in CrafterCMS 6.0. `showEditDialog` (`SHOW_EDIT_DIALOG`) uses it. The `craftercms` global and the legacy `services`, `utils` and `components` paths do not warn at runtime (D17).
* [package] `@mui/system` and `@emotion/cache` are peer dependencies, like the other `@mui` and `@emotion` packages.
* [env] New `craftercms.modules` registry on the `craftercms` global (`get(specifier)`, `has(specifier)`): the shared libraries and contract modules that plugins built with `@craftercms/vite-plugin-studio` read from Studio (#9655). It is for that build output, not for plugin code. A deep `@mui/*` import is answered from the package's barrel; the few files the barrel can't answer (a default export it lacks, e.g. `@mui/utils/useLocalStorageState`, or named exports it lacks, e.g. `@mui/material/zero-styled`) are not provided. `contract.json` lists them (`notProvided`), so the preset fails the build of a plugin that imports one, naming it. `@mui/material/locale` is pure data, so it is not provided either: `contract.json` lists it as `bundled`, and the preset bundles it into the plugin (about 2 kB for one `esES` import), which a plugin author can't change.
* [env] `craftercms.modules` also serves the modules behind the legacy `craftercms.services`, `utils` and `components` namespaces by path (`@craftercms/studio-ui/services/content`, `.../utils/ajax`, `.../components/ConfirmDialog`), from Studio's own instances, so a plugin built with the preset reads them instead of bundling a copy that has none of Studio's auth headers (#9680). They are not part of the stable contract and may change; `contract.json` lists them in a new `legacy` section, and the preset reads a services or utils path from Studio and a component only when the plugin imports its default or the export named like the file. The contract's static imports are now generated into `env/contractModules.generated.ts` (`yarn contract:generate`, checked by a test) instead of being repeated in `env/modules.ts`, and a contract entry may be `lazy: true` (components only, loaded on first render).
* [env] The legacy component paths `components/FieldInformationDialog`, `components/FormsEngine`, `components/ImageEditorDialog` and `components/SkipToMainContent` now resolve through their folder indexes, not the nested `Name/Name` files.
* [env] Removed the deprecated `window.CrafterCMSNext` global (`env/codebase-bridge.tsx`, `env/babel.ts`, `main.legacy.tsx`, `pages/legacy.html`). Use `window.craftercms` (`craftercms.render`, `craftercms.components`, `craftercms.libs`, `craftercms.services`, `craftercms.utils`) instead; pages that waited for `CrafterCMS.CodebaseBridgeReady` now wait for `CrafterCMS.RuntimeReady`.
* [env] Removed the legacy RequireJS guest bootstrap (`templates/web/overlayhook.ftl`, `site/website/overlayhook/`, `static-assets/libs/requirejs/`, and Engine's `cstudio-support.ftl`). Use Experience Builder (`craftercms-xb.umd.js` / `@craftercms/experience-builder`) instead.
* [env] New `craftercms.render(container, component, props?, options?)` on the `craftercms` global. It renders a component, or the name of one in `craftercms.components`, inside `CrafterCMSNextBridge`; `options` are the props of `CrafterCMSNextBridge`. It resolves with `{ unmount }`.
* [utils/dialogs] New Promise-returning dialog helpers for plugins, part of the plugin contract (#9655): `openContentForm`, `openConfirmDialog`, `openErrorDialog`, `openCodeEditor`, `openWidgetDialog`, `openPublishDialog`, `openHistoryDialog`, `openDependenciesDialog`, `openPreviewDialog`, `openPathSelector` and `openBrowseFilesDialog`. Each opens one of Studio's dialogs without Redux and settles exactly once. It resolves when the dialog leaves: with its result (`{ saved: true, path }` for a saved form, `true` for a confirm, the publish response, the selected path, the picked file or files), or `undefined` (`false` for a confirm) on cancel, close or navigation. They never reject for a cancel, and reject only when the request genuinely fails, as `openContentForm` does. `openContentForm` takes only `path`, `readonly` and `selectedFields`, and opens on the active site, the only one the forms engine loads. A `site` option is rejected as `invalid-options`, and the call resolves `undefined` without opening the form when the active site is not the one that was checked when the check started, whether the check found a problem or not (a switch away and back does not count). It rejects with a `ContentFormError`, also exported from `utils/dialogs`, before any form opens when the form can't do its job. The error `code` is one of `invalid-options` (including any other option), `not-found`, `no-permission`, `locked` (another user holds the lock) or `request-failed`. Outcomes the user chooses resolve and real failures reject (D-61). `openBrowseFilesDialog` opens Studio's own file browser (upload off unless `allowUpload`), so plugins no longer need to bundle `BrowseFilesDialog`, whose bundled copy has no session with Studio and gets 401 responses.
* [state/reducers/dialogStack] Create-mode content forms are no longer deduplicated: each creation request opens its own form so its callbacks always run. An edit of an item that is already open still brings up its form.
* [utils/subjects] Messages posted to Studio's window reach the guest-to-host bus only from the preview's origins: those of `guestBase` and `previewLandingBase` (Studio's own origin in production, where Studio proxies the preview). Studio messages (`meta.craftercms`) from any other origin are ignored (#9655). A script running in the previewed site posts from the preview's origin and is not affected; `getGuestToHostBus().next(...)` from a plugin in Studio is not affected either.
* [GlobalDialogManager]
  * Removed the `minimizedTabs` dialog state slice (`state.dialogs.minimizedTabs`) and the static minimized tabs mount. Minimized dialogs are shown by their own `MinimizedBar`.
  * Removed the `useMinimizeTab` hook and the `pushTab`, `popTab` and `updateTab` actions.
  * Removed the `history`, `viewVersion`, `compareVersions` and `itemMenu` slices from `state.dialogs`. `SHOW_HISTORY_DIALOG`, `SHOW_VIEW_VERSION_DIALOG` and `SHOW_COMPARE_VERSIONS_DIALOG` still open their dialogs on the dialog stack. `SHOW_ITEM_MENU` and `CLOSE_ITEM_MENU` are aliases of `SHOW_ITEM_MEGA_MENU` and `CLOSE_ITEM_MEGA_MENU`.
  * Removed `FETCH_CONTENT_VERSION`, `FETCH_CONTENT_VERSION_COMPLETE` and `FETCH_CONTENT_VERSION_FAILED`, and the `FetchContentVersion` type. Dispatching them has no effect. `ViewVersionDialog` loads its own version.
* [versions] Removed the `versions` state slice (`state.versions`) and its actions and epics in `state/actions/versions.ts` and `state/epics/itemVersions.ts`, including `fetchItemVersions`, `compareBothVersions`, `compareToPreviousVersion`, `revertContent`, `revertToPreviousVersion`, `versionsChangePage`, `versionsChangeLimit`, `versionsChangeItem` and `resetVersionsState`. Only `revertContentComplete` remains.
  * `FETCH_ITEM_VERSIONS` is no longer handled; dispatching it has no effect.
* `HistoryDialog` and `CompareVersionsDialog` no longer take a `versionsBranch` prop. They load their own data from the props they are given: `item`, `rootPath`, `isConfig`, `environment` and `module` for `HistoryDialog`, and `item` and `versions` for `CompareVersionsDialog`.
  * The `VersionsStateProps` and `CompareVersionsBranch` types have been removed from `models/Version.ts`.
* [dialogStack]
  * `pushDialog` takes an optional `singletonKey`. If an item with the same key is open it is restored (un-minimized) instead of pushing a new one. The built-in path dedupe for `CodeEditorDialog` and `FormsEngineDialog` moved to this key, so callers that push those dialogs directly must pass `singletonKey` to keep one instance per path.
  * A `show*` action opens a new instance when one is already open. The first instance keeps the fixed id (e.g. `CONFIRM_DIALOG`). Later ones get `<fixedId>:<random>` and record the fixed id as `legacyKey`. `update*` and `close*` actions target the newest open instance.
  * `pushDialog` with an `id` that is already on the stack, including an item that is still fading out after a close, is ignored and warns in development. Before, it replaced that item. Use `updateDialogState` to change an open item, or push without an `id` to open another instance.
* [services/auth] Removed `fetchSSOLogoutURL` (and `FetchSSOLogoutUrlResponse`). It had no callers, and the endpoint it called (`/studio/api/2/users/me/logout/sso/url`) has no handler left.
* [utils/object] Removed `extendDeep` and `extendDeepExistingProps`, the deprecated aliases of `extend`. Use `extend(target, source)` and `extend(target, source, { existingOnly: true })`.
* [services/contentTypes] Removed `fetchPreviewImage`. Use `fetchContentTypePreviewImageUrl` instead.
* [utils/resource] Removed `createFakeResource`, `createResource` and `createResourceBundle` utils.
* [utils/constants] `components` (the component registry) no longer holds the ~4,250 MUI Rounded and Outlined icons as entries. `@mui/icons-material/<Name>` ids still resolve through `get()` and `has()`, from a generated table that loads on demand, and a component `set()` under such an id wins. Enumerating the registry (`keys()`, `entries()`, `forEach()`, `size`, spread) no longer lists icon ids. An unknown icon id warns once and renders the error icon with an "Icon <id> not found. Check config." tooltip. New `isRegistered(id)` (explicit entries only) and `resolves(id)`.
* [env] Removed `env/registerRoundedIcons.ts` and `env/registerOutlinedIcons.ts`, which registered every MUI Rounded and Outlined icon at startup. Their ids now load on demand from the generated `env/iconLoaders.ts` table, which is internal. Plugins that imported either module should drop the import and look icons up by id through `components` (see `[utils/constants]` above).
* [utils/datetime] No longer imports moment, so moment-timezone is no longer part of Studio's startup. The timezone functions are written with `Intl` rather than loading moment lazily, since the exports are synchronous and also exposed to plugins as `craftercms.utils.datetime`. All exports keep their names and signatures and stay synchronous. Changes plugin authors may notice:
  * `getTimezones()` returns the IANA names the browser supports plus `UTC`. Legacy aliases such as `US/Eastern` are no longer listed, though still accepted as input.
  * Offsets and daylight saving rules come from the browser's timezone data instead of a copy bundled with Studio.
  * New `asRelativeTime(date, intl?, now?)`: relative times ("in 5 minutes", "2 hours ago") worded by the browser's locale data for Studio's locale. The activity dashlets and the login lockout message use it, so their wording changes (e.g. "in 1 minute" instead of "in a minute", "tomorrow" instead of "in a day").
* [utils/content]:
  * Removed `parseLegacyItemToBaseItem`, `parseLegacyItemToSandBoxItem` and `parseLegacyItemToDetailedItem`. Replaced by `parseLegacyItemToContentItem`.
  * Moved `PathNavigator/utils.ts` `isVideo`, `isAudio` and `isPdfDocument` functions to `utils/content.ts`.
  * Removed `parseLegacyItemToContentItem` and `getLegacyItemSystemType`.
* [utils/path]:
  * Removed `getPasteItemFromPath` and `addToPasteItem`.
  * Removed `getEditFormSrc` and `getCodeEditorSrc`. Both built URLs for the removed `/studio/legacy/form` page.
* [utils/system]:
  * Removed `pickShowContentFormAction`. Replaced by `showContentForm`, which always opens `craftercms.components.FormsEngineDialog`. The `useLegacyFormEngine` localStorage flag is no longer honored.
  * `showContentForm` takes an optional `onClosed`, called once when the form dialog leaves the dialog stack.
* [components]
  * The shared focus-visible ring (`styles/focusRing.ts`, `ui/scss/src/_focus-ring.scss` and the `CrafterThemeProvider` `focusVisible` patch) is from #9376. This PR applies it to the controls it touches.
  * [SelectionList] `onItemClicked` is now `(event: MouseEvent | null, path: string)`. The event is always `null`; selection comes from the checkbox, which the item text labels.
  * [ToolsPanelListItemButton] New optional `secondaryActionLabel`. When `onSecondaryActionClick` is set, the trailing button's default accessible name is `Open {title}`.
  * [ToolsPanelListItemButton] The row renders as a `div` instead of an `li`, since tools panel widgets are not placed in a list. New optional `listItemComponent` prop sets the row's root element; pass `listItemComponent="li"` when placing the row inside a `List`. (`component` still applies to the inner button.)
  * [PaddingModeSwitchListItem] New optional `component` prop. It renders as a `div` by default instead of an `li`; pass `component="li"` when placing it inside a `List`.
  * [PaddingModeSwitchListItem] Helper text renders inside the row. A sibling paragraph under a `List` is not a list item.
  * [PreviewSettingsPanel] Each setting's helper text is inside its list item, and the section rules are the list item divider. The settings `ul` only contains `li` elements.
  * Removed `pages/QuickCreateMenu` component.
  * Removed `SuspenseWithEmptyState` and `WithEmptyState` components.
  * Removed `resource` prop from StoreProvider
  * Removed `styles` prop from `ErrorState`, `ApiResponseErrorState`, `BlueprintForm`, `LoadingState`, `ConfirmDialog`, `AlertDialog`
  `LauncherSection`, `AceEditor`, `ItemDisplay`, `PasswordRequirementsDisplay`, `PublishDialogForm`, `ItemStateIcon`, `ResizeableDrawer`,
  `GlobalAppToolbar`, `ViewToolbar`, `PublishingStatusAvatar`, `ItemPublishingTargetIcon` and `EmptyState`. Replaced by`sxs` prop.
  * Removed `sectionStyles` and `tileStyles` props from `LauncherGlobalNav`. Replaced with `sectionSxs` and `tileSxs`.
  * Added `sxs` prop to `CrafterCMSLogo`, `SiteSwitcherSelect`, `ConfirmDialog`, `ContextMenu`, `BlueprintForm`, `ErrorState`,
  `GlobalAppToolbar`, `ItemActionsMenu`, `ItemDisplay`, `ItemMegaMenuUI`, `ItemPublishingTargetIcon`, `ItemStateIcon`, `LauncherSectionUI`,
  `LauncherSiteCard`, `LauncherTile`, `LoadingState`, `LoginForm`, `LogoAndMenuBundleButton`, `PagesSearchAhead`, `PasswordRequirementsDisplay`,
  `PathNavigator`, `PathNavigatorBreadcrumbs`, `PathNavigatorHeader`, `PathNavigatorList`, `PathNavigatorUI`, `PathNavigatorTree`,
  `PathNavigatorTreeItem`, `PathNavigatorTreeUI`, `PublishDialogForm`, `PublishingStatusAvatar`, `PublishingStatusTile`, `ResizeableDrawer`,
  `SearchBar`, `SingleItemSelector`, `SiteTools`, `ToolPanel`, `ViewToolbar` and `CrafterCMSIcon`.
  * Added `sx` prop to `FilterDropdown`, `PathNavigatorHeader`, `SiteTools`, `SiteSearchFilters` and `PublishingStatusAvatar`.
  * Removed `RejectDialog` component. Now handled by `PublishingPackageReviewDialog`.
  * Removed `emailOnApprove` option from `PublishDialog` form.
  * Removed `PublishDialog/styles.ts` file.
  * `PackageDetailsDialog`: Updated `packageId` prop to be of type `number`.
  * `PublishOnDemandForm`: Removed `bulkPublishCommentRequired` and `publishByCommitCommentRequired` props.
  * `PublishingQueue/FilterDropdown`: Removed `filterStates` and `handleEnterKey` props.
  * `PublishingQueue/PublishingPackage`: Removed `id`, `schedule`, `approver`, `state`, `environment`, `comment`, `filesPerPackage` and `setFilesPerPackage` properties. Added `pkg` property of type `PublishPackage`.
  * `PackageDetailsDialog`: Update packageId prop to be of type number.
  * Removed `WorkflowCancellationDialog`. Replaced by `ViewPackagesDialog`.
  * Removed `UnlockPublisherDialog` component.
  * `PackageItems`: Component no longer shows the publishing target icon for items.
  * [ChangeContentTypeDialog] `rootPath`, `compact`, `selectedContentType` props removed. Prop `initialCompact` added.
  * [ContentTypesFilter] Completely redone. Props are now same as @mui/material/SelectProps
  * [NewContentCard] Removed
  * [ContentTypesGrid] Removed
  * [ContentTypesLoader] Removed
  * [NewContentDialog] Props `rootPath`, `compact` removed. Prop `initialCompact` added.
    * Prop `onContentTypeSelected` changed its signature from sending an object with `authoringBase`, `path`, `isNewContent`, `contentTypeId`, `onSaveSuccess` to `{ path: string; contentType: ContentType }`
  * [CompareVersions] Removed.
  * [EnhancedDialog] Removed unused `id` prop.
  * [CompareVersionsDialog] Added `subtitle`, `selectionContent`, and `fields` properties.
  * [ViewVersionDialog] Added `onClose` property.
  * [ViewVersionDialog] Removed `contentTypesBranch` prop. Content types are read from the store.
  * [CompareVersionsDialog] Removed `contentTypesBranch` prop. Content types are read from the store.
  * [ViewVersionDialogContainer] Added `showXml` and `data` properties.
  * [DeleteDialog] Removed `childItems` and `dependentItems` props. Dependencies are not in redux state anymore.
  * [RenameAssetDialog] Removed `dependantItems` and `fetchingDependantItems` props. Dependencies are not in redux state anymore.
  * [PublishingStatusTile] Removed `enabled` and `status` properties. Replaced with `publishingStatus` (type `PublishingStatus`).
  * [PublishDialog]
    * Added `buildPathTrees` util that builds a tree structure from a list of paths, grouping them by root directories.
  * [PublishDialogForm]
    * Removed `state`, `published`, `publishingTargetsStatus`, `onPublishingChannelsFailRetry`, `submissionCommentRequired`, `publishingChannels` and `onChange` props. Added `onSubmit`, `formState`, `onInputChange`, `onDateTimePickerChange`, `showRequestApproval`, `isPromote`, and `onFetchedPublishedTargets` props.
    * Updated `PublishFormProps` type to `PublishDialogFormProps` interface.
  * [PublishingStatusButtonUI] Removed `numberOfItems`, `totalItems` and `status` properties. Added `published` and `currentTask` properties.
  * Added dialogs: `CancelPackageDialog`, `BulkCancelPackageDialog`, `PublishPackageReviewDialog`, `PublishingPackageResubmitDialog`, `ViewPackagesDialog`.
  * [RenameAssetDialog] Removed `path` and `value` properties. Replaced with `item` property.
  * [ItemDisplay] Updated `item` prop to be of type `LightItem | ContentItem`.
  * `PathNavigator/PathNavigatorTree`: Updated `label` prop to be of type `TranslationOrText`.
  * `PathNavigatorTreeUI/PathNavigatorUI/PathNavigatorTreeHeader`: Updated `title` prop to be of type `string | ReactNode`.
  * Removed `LegacyComponentsPanel` component.
  * [EditGroupDialogUI] Updated `onFetchMoreUsers` prop return type to `Promise`.
  * [PackageItemsList] Updated `loadNextPage` prop return type to `Promise`.
  * [TransferListColumn] Updated `onFetchMore` prop return type to `Promise`.
  * [DependenciesDialog] Updated `dependencies` prop to be of type `ContentItem[] | LightItem[]` and `renderAction` prop to be of type `(item: ContentItem | LightItem) => ReactNode`.
  * [RenameContentDialogContainer] Updated `dependantItems` prop to be of type `LightItem[]`.
  * [RenameItemView] Updated `dependantItems` prop to be of type `LightItem[]`.
  * Removed `CopyDialog` component.
  * Removed `LegacyFormDialog` component (`craftercms.components.LegacyFormDialog`). Use `showContentForm` / `craftercms.components.FormsEngineDialog` instead.
  * [TypeList] Added `disableSelected` prop.
  * [UserManagement] Removed delete user functionality. Only `enable`/`disable` users is allowed.
  * [theme] `MuiTooltip` defaults: removed `disableInteractive: true` (tooltips are now hoverable, WCAG 1.4.13) and added `leaveDelay: 200` so the pointer can move onto them. Applies to every Tooltip that does not override them.
  * [NotistackVariant] Error and warning snackbars use `role="alert"`; success, info and default snackbars use `role="status"`. The `default` variant now renders `NotistackDefaultVariant` (registered via the provider's `Components` prop) instead of notistack's `MaterialDesignContent`.
  * [SiteSearchFilters] New optional `embedded` prop (default `true`). When `false`, the accordion titles are h2 instead of h3.
* [hooks]
  * Removed `useLogicResource` hook.
  * Removed `useSelectorResource` hook.
  * Removed `useQuickCreateListResource` hook.
  * Removed `useSystemVersionResource` hook.
  * Removed `useResolveWhenNoNullResource` hook.
  * Renamed `useDetailedItem` to `useContentItem`.
  * Removed `useDetailedItems` hook. Use `useFetchContentItems` instead.
  * Renamed `useFetchSandboxItems` to `useFetchContentItems`.
* Upgrade to the latest version to date of the following libraries:
  * @mui/icons-material
  * @mui/lab
  * @mui/material
  * @mui/x-data-grid
  * @mui/x-date-pickers
  * @mui/x-tree-view
  * Uppy
  * GraphiQL
  * react-window
* Moved getPersonFullName to utils/object
* FE2 TODO: image=>image-picker, text=>input, etc services/contentType typeMap removed
* Removed WidgetDialogContextType, WidgetDialogContext, useWidgetDialogContext. Use `useEnhancedDialogContext` instead.
* [services]
  * [services/plugin] `buildFileUrl` returns the path form of the plugin file URL, `/studio/1/plugin/{site}/file/{pluginId|_}/{type}/{name}/{file path}` (`_` when the plugin has no id), instead of `/studio/1/plugin/{site}/file?type=..&name=..&filename=..&pluginId=..`. The signature is unchanged. Don't build plugin file URLs by hand or parse them as query strings. Relative references inside a plugin file (ES module imports, CSS assets) now resolve against the file's own folder (craftersoftware/craftercms#9656). A plugin with an id can reach any file under its plugin folder that way, as long as the plugin folder pattern (`studio.configuration.plugin.base.pattern`, `/config/studio/static-assets/plugins/${id}/${type}/${name}` by default) ends in `/${type}/${name}`; with a custom pattern that doesn't, only `{type}/{name}/{file}` paths can be read, so a root file such as `shared.mjs` is rejected for those plugins too. A plugin without an id has no folder of its own, so its references must stay inside a `{type}/{name}` folder (`../../shared.mjs` from `control/my-control/index.js` is rejected).
  * [services/plugin] `buildFileUrl` throws `InvalidPluginFileError` (`utils/pluginErrors`) when `site`, `id`, `type`, `name` or a segment of the file path is `.` or `..`; `importFile` and `importPlugin` reject with it (craftersoftware/craftercms#9656).
  * [plugin] Plugin build stamp (#9655):
    * New `utils/definePlugin`, which types a plugin descriptor. New optional `PluginDescriptor.build` (`PluginBuildInfo`): what a plugin was built for. `@craftercms/vite-plugin-studio` attaches it at build time and writes the same object to `<file>.stamp.json`. Plugins built without the preset have none, and Plugin Management shows them as Unknown.
    * `registerPlugin(plugin, source?, runningStudioVersion?)`: a plugin whose declared CrafterCMS versions don't include the running Studio's release line is registered anyway, with one console warning.
    * Descriptors that share an id merge into one record: each file adds its widgets, controls, data sources, locales, scripts and stylesheets, provided its controls and data sources pass the same checks as a first registration (`registerPlugin` throws, before merging that file, when for example two descriptors with the same id give different modules for the same data source type). If two different plugin installs share an id, Studio logs one console warning and still merges them. Duplicate ids are not refused. Each script or stylesheet is added to the page once (a URL given as a string and as `{ src }` or `{ href }` is one asset, while an attribute that differs, such as `async`, makes another); one whose request fails is requested again when a later registration lists it.
    * `importPlugin` loads the legacy `craftercms.libs` global only for plugins that need it. Before importing, it reads the plugin's manifest, unless the global is already loaded. A missing, invalid or unanswered manifest (10 s) means the plugin needs it. Dormant until #9656: Studio still publishes the global at startup, so today the global is always loaded and no manifest is requested on import.
    * `fetchPluginStamp`, `forgetPluginStamps`, `ensureLegacyGlobalFor` and `PluginStamp` are Studio internals in `services/pluginStamp` (not exported from `services/plugin`, so not on `craftercms.services.plugin`), not plugin API. Manifests are read once per entry file until Plugin Management installs or uninstalls a plugin; a read that got no answer (a network error, a timeout, a body cut short, or a 429, 502, 503 or 504) is retried on the next read, while a manifest that doesn't exist (404, 500) stays cached.
  * Moved Uppy-backed upload helpers out of `content` into `contentUpload` so consumers can import content APIs without pulling Uppy into their module graph.
    * No longer exported from `@craftercms/studio-ui/services/content`: `createFileUpload`, `uploadBlob`, `uploadDataUrl`, `uploadToS3`, `uploadToWebDAV`.
    * Import these from `@craftercms/studio-ui/services/contentUpload` instead. Do not re-export them from `services/content` (that would restore the Uppy dependency path).
    * The global `craftercms.services.content` API (including upload helpers) remains available via `contentApi`.
  * `publishing/fetchPackages` filters param updated to be a Partial of `target`, `states`, `approvalStates`, `submitter`, `reviewer`, `isScheduled`, `sort`, `offset` and `limit`.
  `environment` is now `target` and `path` was removed from filters param.
  * `publishing/fetchPackage`: `packageId` is now of type `number`.
  * Updated `workflow/approve`: Now it receives `packageId` as a parameter.
  * Updated `workflow/reject`: Now it receives `packageId` as a parameter instead of `items`.
  * Removed `workflow/publish` and `workflow/requestPublish`, replaced by `publishing/publish` and `publishing/publish`.
  * Removed `publishing/cancelPackage` service, replaced by `workflow/cancel`.
  * Removed `publishing/start` and `publishing/stop` services, replaced by `publishing/enable`.
  * Removed `publishing/bulkGoLive`, `publishing/publishByCommits` and `publishing/publishAll` services, replaced by `publishing/publish`.
  * Removed `content/fetchWorkflowAffectedItems` service. Now workflow affected validation is checked against packages using `workflow/fetchAffectedPackages`.
  * Removed `publishing/clearLock` service.
  * Removed `cmis` services.
  * Removed `content/uploadToCMIS` service.
  * Removed `models/CMIS` service.
  * Renamed `content/fetchDetailedItem` to `fetchContentItem`.
  * Renamed `content/fetchItemsByPath` to `fetchContentItems`.
  * Removed `content/fetchSandboxItem`. Replaced by `fetchContentItem`.
  * Removed `content/fetchDetailedItems`. Replaced by `fetchContentItems`.
  * Removed `content/changeContentType`.
  * Updated `dashboard/fetchPublishingHistoryPackageItems` `packageId` parameter to be of type `number`.
  * Updated `dependencies/fetchDependencies` `items` parameter to be of type `string[]`, renamed variable to `paths`
  * Updated `publishing/fetchPackage` `packageId` parameter to be of type `number`, and added the parameter `data`.
  * Updated `publishing/fetchPackages` `filters` parameter to be required, and removed the filters object props `environment` and `path`. Added filters object props `target`, `approvalStates`, `submitter`, `reviewer`, `isScheduled` and `sort`.
  * Removed `sites/fetchLegacySite`. Replaced by `sites/fetchSite`.
  * Updated `configuration/fetchProductLanguages` to use API v2 (`/api/2/system/available_languages`)
  * Updated `dependencies/fetchDependencies` to use API v2 (`/studio/api/2/dependency/{siteId}/publish_dependencies`)
  * Updated `dependencies/fetchSimpleDependencies` to use API v2 (`/studio/api/2/dependency/{siteId}/dependencies`)
  * Updated `dependencies/fetchDependant` to use API v2 (`/studio/api/2/dependency/{siteId}/dependent_items`)
  * Removed `content/fetchLegacyItemsTree` service.
  * Removed `users/trash` service.
* `PublishingItem` interface changes:
  * `approver` is now `reviewer`, of type Person.
  * `comment` is removed, and now there's `reviewerComment` and `submitterComment`.
  * `environment` is now `target`.
  * `items` is now of type `PublishingItem[]`.
  * `state` is now `approvalState`.
  * Added `title`, `submittedOn`, `reviewedOn`,`packageState`, `reviewer`, `liveError`, `stagingError`, `publishedOn`, `packageType`, `commitId`, `publishedStagingCommitId` and `publishedLiveCommitId` props.
* `PublishFormData` interface change: Added `title` prop.
* ExpiredItem interface change: changed `sandboxItem` prop to `contentItem`.
* Removed `SandboxItem` and `DetailedItem` interfaces, replaced by `ContentItem`.
* `DeleteDialogBaseProps` and `FetchDeleteDependenciesResponse` interfaces: Update `childItems` and `dependentItems` to be of type `LightItem[]`.
* `CalculatedPackageResponse` interface: Update `hardDependencies`, `softDependencies` and `items` to be of type `LightItem[]`.
* `approvePublish` and `rejectPublish` are no longer item actions in BaseItem's `availableActionsMap` property.
* [SiteDashboard/utils] Renamed `getValidatedSelectionState` to `getItemsValidatedSelectionState`.
* [state]
  * `actions/content`:
    * Renamed `fetchDetailedItem` action to `fetchContentItem`. Action string changed from `FETCH_DETAILED_ITEM` to `FETCH_CONTENT_ITEM`.
    * Renamed `reloadDetailedItem` action to `reloadContentItem`. Action string changed from `RELOAD_DETAILED_ITEM` to `RELOAD_CONTENT_ITEM`.
    * Renamed `fetchDetailedItemComplete` action to `fetchContentItemComplete`. Action string changed from `FETCH_DETAILED_ITEM_COMPLETE` to `FETCH_CONTENT_ITEM_COMPLETE`.
    * Renamed `fetchSandboxItems` to `fetchContentItems`. Action string changed from `FETCH_SANDBOX_ITEMS` to `FETCH_CONTENT_ITEMS`.
    * Renamed `fetchSandboxItemsComplete` to `fetchContentItemsComplete`. Action string changed from `FETCH_SANDBOX_ITEMS_COMPLETE` to `FETCH_CONTENT_ITEMS_COMPLETE`.
    * Removed `fetchSandboxItem` action. Replaced by `fetchContentItem`.
    * Removed `fetchDetailedItemComplete` action. Replaced by `fetchContentItemComplete`.
    * Removed `fetchDetailedItems` action. Replaced by `fetchContentItems`.
    * Removed `fetchDetailedItemsComplete` action. Replaced by `fetchContentItemsComplete`.
    * Removed `completeDetailedItem` action.
    * Updated `setClipboard` and `restoreClipboard` action payload, removed `paths` and added `includeChildren` property.
  * `actions/dialogs`:
    * Updated `historyDialogUpdate` action type to `UPDATE_HISTORY_DIALOG`.
    * Removed `fetchDeleteDependencies`, `fetchDeleteDependenciesComplete`, `fetchDeleteDependenciesFailed` actions.
    * Updated `newContentCreationComplete` action payload to be `{ item: ContentItem; redirectUrl: string }`.
    * Removed `closeEditDialog`, `editDialogClosed` and `updateEditDialogConfig` actions. `showEditDialog` (`SHOW_EDIT_DIALOG`) is kept, deprecated for removal in 6.0, and also exported from `actions/preview` (#9655). Dispatching it on Studio's store, or posting it from the preview page to Studio's window, opens `craftercms.components.FormsEngineDialog` for its `path` (read-only with `readonly`) through `showContentForm`. Its `onSaveSuccess` and `onClose` callbacks may be functions or actions; the FE1 dialog fields (`open`, `isMinimized`, `inProgress`, `pendingChanges`, `isSubmitting`, `disableHeader`, `dialogId`, `isHidden`) are ignored. Callbacks are not taken from posted messages. New code should use `openContentForm` from `utils/dialogs` to edit or view an existing item. To create new content (`isNewContent`), it should dispatch `showContentForm` from `utils/system`.
    * Updated `fetchRenameAssetDependants` action payload to be `{ path: string; dialogId: string }`.
    * Updated `updateSingleFileUploadDialog` action payload to be `Partial<CreateFileStateProps>`
    * Created `updateLauncher` action.
    * Removed `showCopyDialog`, `closeCopyDialog`, `copyDialogClosed` and `updateCopyDialog` actions.
  * `actions/system`:
    * `showEditItemSuccessNotification` no longer takes a payload. Draft saves don't dispatch it.
    * Removed `workflowEvent`. Replaced by `workflowEventSubmit`, `workflowEventDirectPublish`, `workflowEventApprove`, `workflowEventReject`, `workflowEventCancel`.
    * Updated `contentTypeCreated`, `contentTypeUpdated` and `contentTypeDeleted` action payloads to be `{ contentTypeId: string }` (previously dispatched without a payload). Type Builder saves and deletes, and the content type configuration socket events, now include the content type id.
  * `actions/preview`:
    * `requestWorkflowCancellationDialog`: Removed `path`, replaced by `item`.
    * Removed the `EMBEDDED_LEGACY_*` constants used by the legacy form iframe (`EMBEDDED_LEGACY_FORM_CLOSE`, `EMBEDDED_LEGACY_FORM_SUCCESS`, `EMBEDDED_LEGACY_FORM_RENDERED`, `EMBEDDED_LEGACY_FORM_DISABLE_ON_CLOSE`, `EMBEDDED_LEGACY_FORM_ENABLE_ON_CLOSE`, `EMBEDDED_LEGACY_FORM_ENABLE_HEADER`, `EMBEDDED_LEGACY_FORM_DISABLE_HEADER`, `EMBEDDED_LEGACY_FORM_RENDER_FAILED`, `EMBEDDED_LEGACY_FORM_PENDING_CHANGES`, `EMBEDDED_LEGACY_FORM_SAVE`, `EMBEDDED_LEGACY_FORM_FAILURE`, `EMBEDDED_LEGACY_MINIMIZE_REQUEST`, `EMBEDDED_LEGACY_CHANGE_TO_EDIT_MODE`, `EMBEDDED_LEGACY_FORM_SAVE_START`, `EMBEDDED_LEGACY_FORM_SAVE_END`).
  * `actions/pathNavigator`:
    * Updated `pathNavigatorFetchPathComplete`, `pathNavigatorFetchParentItemsComplete` and `pathNavigatorFetchPathFailed` action payloads to include a `path` property.
    * Updated `pathNavigatorConditionallySetPathFailed` action payload to include a `path` property.
    * Updated `pathNavigatorBulkFetchPathComplete` action payload: each entry in `paths` now includes a `path` property.
    * Updated `pathNavigatorBulkFetchPathFailed` action payload: replaced `ids` with `requests` of type `PayloadWithId<{ path: string }>[]`.
* [models/Publishing]
  * `Package`: Updated id to be of type `number`.
  * `CurrentFilters`: Removed `environment`, `path`, `state` and `page` properties. Added `target`, `states`, `approvalStates`, `submitter`, `reviewer`, `isScheduled`, `sort` and `offset` properties.
  * `PublishingStatusCodes`: Removed `processing`, `queued`, `error` and `readyWithErrors`.
  * `PublishingStatus`:
    * Removed `status`, `lockOwner`, `lockTTL`, `publishingTarget`, `submissionId`, `numberOfItems`, and `totalItems`. Added `currentTask` property.
    * Updated `state` property to be of type `'READY' | 'IN_PROGRESS' | 'COMPLETED'`.
  * `PublishFormData`: Added `title` property.
  * `PublishingTarget`: updated `name` property to be of type `'live' | 'staging'`.
  * `PublishingParams`: Removed `optionalDependencies` and `sendEmailNotifications` properties. Added `paths`, `commitIds`, `requestApproval`, `publishAll` and `title` properties.
* [models/Site]
  * Removed `LegacySite` model. Use `BackendSite` model instead.
* [models/GlobalState]
  * Updated `Clipboard` interface: removed `paths` property, added `includeChildren` property.
* [common-api.js]
  * Removed `CStudioAuthoring.Operations.uploadCMISAsset` and `CStudioAuthoring.Operations.openCMISUploadDialog`.
  * Removed legacy browse page entry points: `CStudioAuthoring.Operations.openBrowse`, `openS3Browse`, `openWebDAVBrowse`, `uploadS3Asset`, `openS3UploadDialog`, `uploadWebDAVAsset`, and `openWebDAVUploadDialog`. Use React `BrowseFilesDialog` / `BrowseExternalAssetDialog` / `ExternalAssetUploadDialog` instead.
  * Removed legacy Forms Engine entry points: `CStudioAuthoring.Operations.openContentWebForm`, `openContentWebFormWithPermission`, `openContentWebFormLegacyFormServer`, `performSimpleIceEdit`, `createNewContent`, `createNewContentForType`, `editContent`, `viewContent`, `addMetadata`; `CStudioAuthoring.Service.reorderServiceCreatePanel`; and `CStudioAuthoring.Utils.form` (`getPluginInfo`, `getPluginError`). Use `showContentForm` / `craftercms.components.FormsEngineDialog` instead.
  * Removed `CStudioAuthoring.ChildFormManager` and `CStudioAuthoring.InContextEdit`.
  * Removed `CStudioAuthoring.Constants.CONTROL_URL` and `CStudioAuthoring.Constants.DATASOURCE_URL` (legacy FE1 control/datasource script roots).
* [CrafterCMSNext] Removed the `mountLegacyConcierge` option from `renderBackgroundUI` and the `mountLegacyConcierge` prop from `CrafterCMSNextBridge`. The `LegacyConcierge` component is removed. It was only mounted by the removed `common-api.js`. It dispatched `fetchContentTypes` when a site was active, refreshed the legacy preview on `reloadRequest` through `CStudioAuthoring.Operations.refreshPreview`, and synced the Amplify `SELECTED_CONTENT_SET` path to Redux with `guestPathUpdated`.
* Removed the legacy Forms Engine runtime (`forms-engine.js`, `cstudio-forms` controls/datasources) and Type Builder (`content-types.js`, content-type-propsheet). Custom FE1 controls/datasources and the legacy Type Builder no longer load.
* Removed the `/studio/form` and `/studio/legacy/form` routes (and their FTLs).
* Removed the legacy `/studio/browse`, `/studio/browseS3`, and `/studio/browseWebDAV` routes (FTLs, site pages, `cstudio-browse` scripts, S3/WebDAV upload dialogs, and `browse` styles/i18n).
* Simplified `/studio/search` (`search.ftl`): removed the legacy `mode=select` / `ChildSearchManager` bridge and the YUI/`common-api` page head. Full-page Search now boots like site-dashboard (React `SearchPage` only). Selection flows use the React Search dialog.
* `/studio/search` no longer redirects to the user dashboard when no site is set, nor to the studio root when the role is empty, and no longer sets `document.domain` from `cookieDomain`. Those redirects came from the removed `head.ftl` and `studio-context.ftl`, and `site-dashboard.ftl` does not do them either. The Search page does not handle a missing active site: it sends the search request with an empty site and shows the resulting error.
* Removed `static-assets/components` entirely (`common-api.js`, dialogs, loader/dialogue/view-controllers, amplify-core duplicate, and i18n resource bundles), plus unused `page-fragments/head.ftl` and `studio-context.ftl`.
* Removed unused `static-assets/libs` leftovers: `datetimepicker`, `handlebars`, `js-cache`, `momentjs`, `routie`, `pako.js`, `upng.js`, and the Bootstrap/Popper bundles (JS and SCSS).
* Removed unused `static-assets/modules` (legacy TinyMCE 3.x / `tinymce2` under `editors/tinymce/v2`). Current RTE uses `static-assets/libs/tinymce`.
* Removed unused YUI 2 assets (`static-assets/yui`, `themes/cstudioTheme/yui`) and the unused `/overlay-css` route. Updated `scripts/link.sh` accordingly.
* Removed unused `static-assets/scripts` leftovers: `animator.js`, `crafter.js`, and `resources/locale-*.json` (only consumers were legacy `common-api`). Kept `craftercms-xb.umd.js` and `preview-landing.umd.js`.
* Removed unused `static-assets/css` (`style.css`, `diff.css`), `templates/web/test.ftl`, and the `/test` site page. Cleared obsolete css/header/footer entries from the studio site level descriptor.
* Removed unused `themes/cstudioTheme/css` sheets `icons.css`, `contextNav.css`, `forms-default.css`, `styleicon.css` and `font-awesome.min.css`. Only the removed `page-fragments/head.ftl` loaded them. External sites or plugins that link them by URL must bundle their own copy. 
* Removed unused `static-assets/libs/fonts` (Raleway, Glyphicons) and the orphaned `_raleway-fonts.scss` partial.
* Trimmed legacy `ui/scss` to only `tinymce-ace` (kept for RTE Ace). Removed unused SCSS sources/outputs (`main`, `temp`, `guest`, `search`, `typography`, `uppy`, `bootstrap-5.3`, `forms-engine`, theme `base`/`global`) plus `libs/bootstrap` / `bootstrap-sass-official` and their npm-content sync.
* Removed the legacy site-config-tools `content-types` tool from blueprints and the sample config. Use `craftercms.components.ContentTypeManagement` (configured in `ui.xml`) instead.
* `form-control` and `form-datasource` plugin installations write their catalog entries into `ui.xml` under `craftercms.components.ContentTypeManagement` (`configuration/controls` and `configuration/dataSources`). See https://github.com/craftersoftware/craftercms/issues/9277.
* Catalog entries that `form-control` and `form-datasource` plugin installations wrote to `site-config-tools.xml` before this change are not moved. The new Type Builder does not read that file, so these entries don't appear until they are migrated. See https://github.com/craftersoftware/craftercms/issues/9277.
* Forms Engine control `<plugin>` entries (and Type Builder's palette) no longer require `pluginId`; `type`, `name` and `filename` are enough, as in Forms Engine v1 and the backend. Plugins without an id are loaded from the site's plugin folder through the `_` form of the plugin file URL (`/studio/1/plugin/{siteId}/file/_/{type}/{name}/{file}`). See https://github.com/craftersoftware/craftercms/issues/9656.
  * `FormDefinitionPlugin.pluginId` is optional. `collectControlPluginLocators` and `collectAffectedPluginControlFields` take `siteId` as their first argument because preload now identifies a plugin by its file URL.
  * A control that can't be used shows an in-place error in its field only. If its module rejects on import or has no `PluginDescriptor` export, the message says it was probably built for the previous forms engine and must be migrated. A file that can't be fetched keeps the generic load error. Saving stays blocked while a control failed to load.
* Removed `craftercms.components.LegacySiteToolsFrame`, the `/legacy-site-config` page (`cstudio-[REDACTED]` console and its tool modules), and `site-config-tools.xml` tool loading. Use modern Site Tools widgets configured in `ui.xml` instead.
* Removed LegacyVersionDialog and the entire associated `/studio/diff` route
* [ItemDisplay/utils]
  * Updated `getItemPublishingTargetText` to return a string. It now receives `formatMessage` as a parameter.
  * Updated `getItemStateText` to return a string. It now receives `formatMessage` as a parameter.
* Removed `react-swipeable-views` packages and replaced it with a new forwardRef `PluginMediaCarousel` component.
* [VideoPlayer] `video.js` is no longer a published peer dependency of `@craftercms/studio-ui`. `VideoPlayer` is now built on `@videojs/react`. The published package declares these peer dependencies instead, which consumers must install at `10.3.0`:
  * `@videojs/react`
  * `@videojs/hlsjs-video` (HLS playback)
  * `@videojs/dash-video` (DASH playback)
  * Plugin changes:
    * Add the three packages above at `10.3.0`. Remove `video.js` and `@types/video.js` from your plugin if they were only there for `VideoPlayer`.
    * Plugins that import `video.js` or `video.js/dist/video-js.css` directly must declare `video.js` as their own dependency. Studio UI no longer provides it or its CSS.
    * Styles that target `.video-js` or `.vjs-*` classes no longer apply, because the component doesn't render them.
  * The props are unchanged (`src`, `autoplay`, `controls`, `height`, `width`, `muted`, `poster`, `type`). Behavior differences:
    * With `controls`, the player fills the container width unless `width` is set, and uses a 16:9 aspect ratio unless `height` is set. Pass them explicitly if your layout depends on sizing.
    * An explicit `type` still wins. Otherwise the type is inferred from the URL path extension, ignoring any query string or fragment. HLS (`.m3u8`, `application/x-mpegurl`, `application/vnd.apple.mpegurl`) and DASH (`.mpd`, `application/dash+xml`) are played by the HLS and DASH adapters, which load on demand.

## 4.2.0

* [utils/xml] Upgrade prettier to v3x which changed from sync apis to async
  * `serialize` no longer formats code
  * `beautify` is now async
* [components]
  * HostUI removed, merged with Host (its container component)
  * EditModeSwitcherUI removed, merged with EditModeSwitcher (its container component)
  * Removed Legacy Dashboard components:
    * `LegacyApprovedScheduledDashlet`
    * `LegacyAwaitingApprovalDashlet`
    * `LegacyInReviewDashlet`
    * `LegacyRecentActivityDashlet`
    * `LegacyRecentActivityDashlet`
    * `LegacyRecentlyPublishedDashlet`
    * `LegacyUnpublishedDashlet`
  * Removed `documentDomain` property from ExperienceBuilder component and its usage in `PreviewConcierge` component
  * `WorkflowCancellationDialogUI`: prop `items` type changed from an async Resource to sync SandboxItem array.
  * `AuthorFilter` removed, merged with ActivityDashlet
  * `UsersAutocomplete` removed
  * `UploadDialog`: Added `autoProceed` prop to enable/disable automatic upload after file selection
  * `DropDownMenuButton` component:
    * Internal structure changed so that ListItem wraps the ListItemButton
    * `listItemProps` are routed to the list `ListItem` component instead of the `ListItemButton`
    * Added `listItemButtonProps` property
  * `DraggablePanelListItem` prop `onMenu` send the pointer event as its first and only argument instead of the anchor element attached to the event. Can get element through `event.currentTarget`.
  * `DateTimePicker` was moved & renamed to `DateTimeTimeZonePicker` to better reflect its functionality and to avoid collision with MUI's DateTimePicker.
    *  Components that used the previous version now use the new DateTimeTimeZonePicker (i.e. CreatePreviewTokenDialog, CreateTokenDialogContainer, PublishDialogForm, PublishDialogContainer, FormEngineControls/DateTime, AudiencesPanelUI)
* [services] Removed services associated with v1 APIs:
  * `fetchLegacyGetGoLiveItems`
  * `fetchLegacyUserActivities`
  * `fetchLegacyScheduledItems`
  * `fetchPendingApprovalPackageItems`
  * `fetchLegacyDeploymentHistory`
  * `getUserPermissions`
    * Use `fetchMyPermissions` instead
  * [services/contentTypes] Add `fetchContentType` service
* [state]
  * `actions/dialogs`: Renamed `updateEditConfig` action to `updateEditDialogConfig`
* [hooks]
  * `usePreviewUrlControl`: Removed `history` prop. Retrieval of search and navigate (previously called 'push') is now done internally.
* Removed deprecated `aws-file-upload` and `aws-video` upload controls.
* Migrated the Studio UI build to Vite/SWC
* Rollup's XB build to use SWC
* Upgraded target compilation to ES2022, dropping many code transforms for features that are supported by most modern browsers such as nullish coalescing, optional chaining, object spreading and destructuring.
* The `allowedContentTypes` ContentTypeField validation changed from being an array to a Record<contentTypeId, { embedded?: true; shared?: true; sharedExisting?: true; }>
* Remove legacy `browseCMIS` dialog and `openCMISBrowse` function from common-api.
* Remove `CMIS-repo`, `CMIS-upload`, `img-cmis-repo`, `img-CMIS-upload`, `video-cmis-repo` and `video-CMIS-upload` datasources.
* `ICEConfig` TypeScript `interface` changed to be `type`. It now accepts either the (model) or (modelId & path).
* The `acecode` TinyMCE plugin (for code-highlighted Rich Text Editor code editing), renders the code exactly as Tiny provides without decoding entities.
* `compareVersion` action creator was removed as the action is no longer in use and handled.
* Many dependencies and peerDependencies have been updated to in most cases a newer **major** release.
  * [@craftercms/studio-ui] @craftercms/uppy@4.2.0, @graphiql/plugin-explorer@^3.0.1, @mui/x-data-grid@^7.13.0, @mui/x-date-pickers@^7.13.0, @mui/x-tree-view@^7.13.0, @prettier/plugin-xml@3.3.0, @reduxjs/toolkit@^2.2.5, @types/ace@^0.0.52, @types/react@^18.3.2, @types/react-dom@^18.3.0, @types/react-swipeable-views@^0.13.5, @types/video.js@^7.3.58, clsx@^2.1.1, fast-xml-parser@^4.3.6, graphiql@^3.2.2, graphql@^16.8.1, graphql-ws@^5.16.0, marked@^12.0.2, marked-highlight@^2.1.1, moment-timezone@^0.5.45, nanoid@^5.0.7, prettier@^3.2.5, react-hotkeys-hook@^4.5.0, tss-react@^4.9.10, query-string@^9.0.0, react-redux@^9.1.2, react-router-dom@^6.0.0, redux@^5.0.1, redux-observable@^3.0.0-rc.2, video.js@^8.12.0
  * [@craftercms/experience-builder] @craftercms/classes@4.2.0, @craftercms/content@4.2.0, @craftercms/ice@4.2.0, @craftercms/search@4.2.0, @craftercms/studio-ui@4.2.0, @reduxjs/toolkit@^2.2.5, @rollup/plugin-alias@^5.1.0, @types/react-dom@^18.3.0, react-hotkeys-hook@^4.5.0, react-is@^18.3.1, uuid@^10.0.0, react-redux@^9.1.2, redux@^5.0.1, redux-observable@^3.0.0-rc.2
  * [@craftercms/search] uuid@^10.0.0
  * [@craftercms/redux] @reduxjs/toolkit@^2.2.2, redux@^5.0.1, redux-observable@^3.0.0-rc.2
  * [@craftercms/classes] query-string@^9.1.0

## 4.1.6
* `ICEConfig` TypeScript `interface` changed to be `type`. It now accepts either the (model) or (modelId & path).

## 4.1.5
* [common-api.js]
  * `CStudioAuthoring.Utils.showConfirmDialog`: Added function overload to receive a `props` style object as first and only argument. The props argument would contain all ConfirmDialog props. Original set of arguments still supported for backward compatibility.
* Removed `item` property from EditModeSwitch component and its usage in `PreviewSettingsPanel` component
* `pathNavigatorTreeFetchPathChildrenFailed` action creator payload requires a `path` property.

## 4.1.4
  * `UploadDialog`: Added props `endpoint`, `method`, `headers`, `meta`, `allowedMetaFields`, `useFormData`, `fieldName` and `onFileAdded` for additional control over the upload process.

## 4.1.3

* HostUI removed and merged into Host
* Upgraded yarn
* Upgrade to the latest version to date of the following libraries:
  * @mui/*
  * jquery
  * moment
  * ace
  * bootstrap
* Replace Navigators to work with new bulk children fetcher api
* `utils/content/parseContentXML` & `utils/content/parseElementByContentType`: new argument added to the bottom of the arguments list: `unflattenedPaths`. The argument should be an object that will be populated by the method with `path: object` pairs for the unflattened content items whose data is incomplete while processing.
  * This argument is likely to be required in next versions of the package.
* **Breaking Changes**
  * `services/content/insertComponent`: function now requires the parent document content type and the path argument moves to being earlier in the argument list.
    The shifting of the arguments seeks a more coherent argument order, grouping parent-related arguments first, followed by inserted instance related arguments, and finally supportive arguments last.
    * **Previously**: siteId, parentModelId, parentFieldId, targetIndex, **_insertedItemContentType_**, **_insertedContentInstance_**, _**parentDocPath**_, isSharedInstance, shouldSerializeValueFn?
    * **Now**: siteId, _**parentDocPath**_, parentModelId, parentFieldId, targetIndex, _**parentContentType**_, _**insertedContentInstance**_, _**insertedItemContentType**_, isSharedInstance, shouldSerializeValueFn?
  * `services/content/insertInstance`: function now requires the parent document content type and the path argument moves to being earlier in the argument list.
    The shifting of the arguments seeks a more coherent argument order, grouping parent-related arguments first, followed by inserted instance related arguments, and finally supportive arguments last.
    * **Previously**: siteId, parentModelId, parentFieldId, targetIndex, insertedInstance, _**parentDocPath**_, datasource?
    * **Now**: siteId, _**parentDocPath**_, parentModelId, parentFieldId, targetIndex, _**parentContentType**_, insertedInstance, datasource?
  * `components/LegacyComponentsPanel/utils/fetchAndInsertContentInstance`: the function now requires the parent content type id as its last argument. Note this whole component module is likely to be removed in the future.

## 4.1.2

* Update return type of configuration/fetchHistory and content/fetchItemHistory to `ItemHistoryEntry[]`.
* Update content/fetchItemHistory service to use new `/studio/api/2/content/item_history` API.
* Removed deprecated `Guest` component. Use `ExperienceBuilder`.
* Removed deprecated RenderField prop `format`. Use `render`.

## 4.1.1

* SandboxItem and DetailedItem changes:
  * Update `creator` and `modifier` props to be of type `Person`.
  * Add `submitter` prop of type `Person`.
  * Add `dateSubmitted` prop of type string.
* Update PendingApprovalDashlet and ScheduledDashlet to use new `submitter` and `dateSubmitted` props.
