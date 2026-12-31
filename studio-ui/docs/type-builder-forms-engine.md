# Type Builder & Forms Engine — Agent Context

> Living backbone for TB/FE modernization work. **Read this first** in any new agent/session before changing related code. Keep it current: update _Open decisions_, _Progress_, and _Known pitfalls_ when you learn something durable.

Last updated: 2026-12-10

---

## 1. What these systems are

Crafter Studio is the authoring UI for CrafterCMS.

| Role                  | Purpose                                                                                             |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| **Type Builder (TB)** | Models _Content Types_ (pages, components, …). Authors of the CMS use it to define structure.       |
| **Forms Engine (FE)** | Takes a content type’s form definition and renders the authoring form. Saving produces content XML. |

Pipeline:

```text
TB (edit type)
  → writes type artifacts under /config/studio/content-types/<objectType>/<typeName>/
  → form-definition.xml (single type artifact)
       ↓
FE (edit content)
  → reads type definition + existing content (or empty for create)
  → renders form UI
  → saves content XML (e.g. /site/website/.../index.xml)
```

Local sandbox site for inspection:

`/Users/rart/Workspace/craftercms/4.x/crafter-authoring/data/repos/sites/crafterqai/sandbox`

| Concern       | Path in site                                                 |
| ------------- | ------------------------------------------------------------ |
| Content       | `/site/website`, `/site/components`, …                       |
| Content types | `/config/studio/content-types/{page\|component}/<typeName>/` |
| Studio config | `/config/studio/` (`ui.xml`, `site-config.xml`, …)           |
| Templates     | `/templates/web/...`                                         |

Typical type folder contents:

- `form-definition.xml` — single type artifact (sections, fields, datasources, type-level properties, plus former `config.xml` fields after the 5.0.0.2 merge)
- optional: `controller.groovy`, thumbnail image, `form-controller.js`
- `config.xml` — **gone** on blueprints and on sites upgraded through 5.0.0.2 (`content-type-merge-v5.0.0.2.xslt` from [#8769](https://github.com/craftersoftware/craftercms/pull/8769) copies selected fields into the form definition, then deletes the file)

---

## 2. Centric files (legacy vs next)

### Legacy (YUI / static-assets) — removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197)

**History only.** The YUI Type Builder and Forms Engine entry points were deleted in [#9197](https://github.com/craftersoftware/craftercms/issues/9197). Do not treat these paths as present on this branch.

Last commit that still had the files: [`4a6b57d9`](https://github.com/craftersoftware/craftercms/tree/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components) —

| Module       | Historical entry                                                                                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type Builder | [`cstudio-admin/mods/content-types.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js) |
| Forms Engine | [`cstudio-forms/forms-engine.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js)             |

### Next (React / `ui/app`)

| Module           | Reality check        | Entry / package                                                                                                                    |
| ---------------- | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Forms Engine** | Actively implemented | `ui/app/src/components/FormsEngine/` — centric: `FormsEngine.tsx`                                                                  |
| **Type Builder** | Actively implemented | `ui/app/src/components/ContentTypeManagement/` — shell: `ContentTypeManagement.tsx`; centric editor: `components/EditTypeView.tsx` |

- TB reuses FE internals to edit type/field properties via virtual forms (`TypeBuilderFormsEngine.tsx`, descriptors).

### FE layout (high signal)

```text
FormsEngine/
  FormsEngine.tsx          # shell, stack, load, layout modes
  FormsEngineDialog.tsx
  types.ts
  components/              # FormLayout, headers, SectionAccordion, SaveCard, …
  controls/                # Text, RTE, NodeSelector, Repeat, ImagePicker, …
    repeatItemDisplay.ts   # repeat row title/summary and reorder rows (§5.5)
  dataSourceHooks/
  lib/
    formsEngineContext.ts  # React contexts
    formUtils.tsx          # atoms, load/save prep, locks
    renderControl.tsx      # ControlWrapper, renderFieldControl
    mediaDialogs.tsx       # show*Dialog, image restrictions
    dateExpressions.ts     # date/time populate expressions (pure)
    controlMap.ts / dataSourceMap.ts
    valueRetrievers.ts / valueSerializers.ts / validators.ts
    useSaveForm.tsx
    formItem.ts            # useFormItem*: the form's content item, subscribed at the leaf
    useFormEntryWiring.ts  # item gate; getItem / dataSourceServices published on the stable entry
    fieldValueFormatters.ts # per-control display text for a field value (repeat rows)
    repeatItemKeys.ts      # row keys per repeat field (WeakMap, never saved); carry on every item replacement (item form save, selected-fields write, close restore, controller `setValue`)
    formConsts.ts          # XmlKeys, errors
```

State: Jotai atoms + React context (`StableFormContext`, `ItemMetaContext`, …). Redux for site/content-types catalog and dialogs.

**Changed fields: state vs events.** Which fields differ from the checkpoint is _state_: `StableFormContext.changedFieldIds` is one Jotai atom holding an immutable `ReadonlySet<string>` (null in Type Builder's read-only chips). `changedFieldAtom(changedFieldIds, fieldId)` derives a cached per-field boolean, so a field re-renders only when its own flag flips. Replace the set to change it, never mutate it, and keep the same reference when membership does not change (`withChangedField`); insertion order is the order fields were first changed. Writers: value atoms (`trackFieldChange`, before they emit), `applyValuesCheckpoint` (save), `clearStackPendingFlags` (parent save with open item forms) and Type Builder's commit, which set a new set or `EMPTY_CHANGED_FIELD_IDS`. `fieldUpdates$` is the internal _event stream_ of value writes only (a `Subject<FieldUpdate>`, payload `{ fieldId }`): it fires after the set is updated and never for clears. The public controller `fieldChanges` and `onFieldChange` are built on that stream but are decoupled from the mechanism (each fires once per value write with the value, API version unchanged); controllers and plugins never see the store, the atoms or the Subject.

#### FE2 subscription rules

A form has dozens to thousands of fields, so what a component subscribes to decides how much re-renders when an item changes (a lock, a workflow refetch, a socket event, a save). Rules, in order of preference:

- **The content item is not in a form-wide context.** There is no `ItemContext`. `FormItemKeyContext` holds the `itemsByPath` key of the form's item (`null` in create mode); it changes only when the form moves to another path (a saved rename), never when the item's content changes.
- **Render it where it is shown.** `useFormItem()` (whole item), `useFormItemPath()`, `useFormItemLabel()` or `useFormItemSelector(selector, equalityFn)` (`lib/formItem.ts`) subscribe the calling component only. Use `useFormItem()` in leaf components that render item metadata (`EditModeHeader`, `EditModeMetadata`, the embedded rows of `NodeSelector`); otherwise select what you read.
- **Read it when it runs.** Callbacks and effect bodies that need the item only when they execute (lock/unlock, save, `expandPath` macros, opening a dialog) call `StableFormContext.getItem()`. It reads the live Redux item with the current key, so it is fresh immediately after a dispatch and follows a rename, and its identity never changes. It returns `null` when the form has no item. Don't read the item into render just to use it in a callback, and don't put it in an effect's dependencies when only its path matters (`useAffectedPackagesRefetch` reads the path when the event arrives).
- **Never subscribe to a whole slice from a field or control.** `useItemsByPath()` re-renders on any item change. Select the paths you show: `useItemsByPaths(paths)` (shallow-equal, per-path) or a one-path selector with `useSelection`.
- **The wrapper watches existence only.** `FormBootstrap` (in `FormsEngine.tsx`) selects `Boolean(item exists)` through `useFormItemGate`, which also takes the form out of `ready` when the key's item is missing (a rename landing before the new path is stored) so prep runs again. It does not re-render for item content updates, and neither does the orchestrator's tree except through its own atoms.
- **Invalid ids and save requirements are not `fieldUpdates$` subscribers.** `useInvalidFieldIds` reads the shared `invalidFieldIds` atom (membership updated per field when that field's validation settles; one `watchInvalidFieldIds` watcher per form, shared by the local and parent readers). `useMinimumSaveRequirements` reads a derived atom over the file-name validity and internal-name value atoms, returning the previous list when membership is unchanged so an internal-name keystroke does not re-render the orchestrator. Neither re-reads every validation result on each edit. The remaining `fieldUpdates$` subscribers (pending flag, version comment, item-mode write-through) are side effects: they react to the act of a write, then read state.

The stable form entry (`StableFormContextProps`) carries two members the host publishes for fields, both from `useFormEntryProvisioning` in a layout effect (not during render):

- `getItem()`: required. `createFormStackData` and the Type Builder's virtual form default it to `() => null`.
- `dataSourceServices`: optional, created once per form (rebuilt only if the dispatcher, site or forms API change), so every `ResolvedControlRenderer` shares one object. This is the seam for per-form services. A form context that doesn't provide it, such as the Type Builder's virtual form (`ContentTypeManagement/utils.ts`), makes each `ResolvedControlRenderer` build its own as a fallback.

`ResolvedControlRenderer` (`lib/renderControl.tsx`) reads both from the stable entry and keeps `expandPath` identity-stable, so an item update re-renders neither the field nor its data-source context. Tests: `lib/formItem.render.test.ts`, `lib/fieldSubscriptions.render.test.ts`, `controls/NodeSelector.render.test.ts`, `hooks/useItemsByPaths.render.test.ts`, with the harness in `lib/formItemTestHarness.ts`.

### TB (ContentTypeManagement) layout (high signal)

```text
ContentTypeManagement/
  ContentTypeManagement.tsx   # list | edit | create
  utils.ts                    # serialize/deserialize helpers, TypePropsToEdit, paths
  controlMap.ts / suffixesMap.ts
  descriptors/                # control & datasource “virtual type” descriptors
    controls/  dataSources/  archetypes.ts
  controls/                   # TB-specific property editors (paths, template, …)
  components/                 # EditTypeView, TypeList, TypeBuilderFormsEngine, …
  proposal.xml                # design notes for site-config-tools / plugins
```

Shared XML helpers also appear under `ui/app/src/components/XmlTools/`.

Domain model: `ui/app/src/models/ContentType.ts` (`ContentType`, `LegacyFormDefinition`, `SerializeToXmlContentTypeStructure`, …).

Constants:

- Content types base path: `/config/studio/content-types` (`CONTENT_TYPES_BASE_PATH` in CTM `utils.ts`)

---

## 3. Artifacts & data flow

### form-definition.xml

Root `<form>` — the single type artifact Studio and TB2 read/write. Roughly:

- Identity: `title`, `description`, `objectType`, `content-type`, `imageThumbnail`, `quickCreate`, `quickCreatePath`
- Type properties: `display-template`, `no-template-required`, `merge-strategy` (under `<properties>`)
- Former `config.xml` fields at form root (merged by 5.0.0.2): `paths` (includes/excludes), `delete-dependencies`, `copy-dependencies`, `previewable`, `allowed-roles`
- Written by TB2 or already present on forms: `controller`
- `<sections>` → `<fields>` (controls with `<properties>` / `<constraints>`)
- `<datasources>`

FE loads this (via Studio APIs / content-type catalog) to build the author form. FE save writes **content** XML, not the form definition.

**Allowed Destinations** (paths, copy/delete deps, previewable) is available in TB2 (`commonDescriptors.ts` `allowedDestinations` section). **Allowed Roles** and pass-through of unmodeled form data: [#9288](https://github.com/craftersoftware/craftercms/issues/9288) / [#9290](https://github.com/craftersoftware/craftercms/pull/9290). **`noThumbnail`** removed from model and blueprints: [#9289](https://github.com/craftersoftware/craftercms/issues/9289) / [#9310](https://github.com/craftersoftware/craftercms/pull/9310).

### config.xml (merged / dropped)

Historical sibling of `form-definition.xml` (`<content-type>` root). The 5.0.0.2 upgrader (`content-type-merge-v5.0.0.2.xslt`, [#8769](https://github.com/craftersoftware/craftercms/pull/8769)) copies `previewable`, `paths`, `delete-dependencies`, `copy-dependencies` and `allowed-roles` into the form definition, then deletes `config.xml`. `noThumbnail` is no longer modeled or shipped in blueprints ([#9310](https://github.com/craftersoftware/craftercms/pull/9310)). Blueprints no longer ship `config.xml`; TB2 does not write it.

Studio’s content-type APIs (`ContentTypeServiceInternalImpl`) load **`form-definition.xml` only** for type metadata (paths, previewable, roles, thumbnail, …). `studio.configuration.site.contentTypes.configFileName` is still used, but only by `ContentTypeConfigMergeUpgrader` to locate the `config.xml` it merges and deletes. `createConfigPathFromTypeId` (`utils/contentType.ts`) is unused (stale import in EditTypeView.tsx). Neither is a live dual-file contract.

### Content XML (FE output)

Example: `samples/index.xml`. Root is `page` / `component` / etc. Includes system fields (`content-type`, `display-template`, `objectId`, `file-name`, `internal-name`, …) plus author fields. Embedded components may be inlined; shared components referenced via includes.

Field id suffixes (`_s`, `_html`, `_o`, `_dt`, …) matter for indexing/Engine — see `suffixesMap.ts` / FE serializers.

---

## 4. Strategic objectives (current effort)

1. **Modern FE** — React FormsEngine replacing `forms-engine.js` (substantial progress).
2. **Modern TB** — ContentTypeManagement replacing `content-types.js`.
3. **Single type artifact** — fold `config.xml` into `form-definition.xml` and delete `config.xml` (**done** at 5.0.0.2 for upgraded sites and blueprints; residual naming/cleanup only).
4. **Descriptors / site-config-tools** — control & datasource listing + property forms driven by code defaults + optional XML overrides/plugins (`proposal.xml`, crawl → walk → run).

Out of scope unless asked: Engine delivery / Freemarker templates beyond how TB stores `display-template`.

---

## 5. How TB and FE couple

- TB **produces** type XML; FE **consumes** it for authoring.
- TB **embeds FE** to edit the type itself and each field’s properties: descriptors define virtual content types; `TypeBuilderFormsEngine` hosts FE controls.
- Shared concerns: `XmlKeys`, value serializers/retrievers, control maps, validation keys.
- Changes to form-definition shape or field XML must stay coherent across:
  - CTM serialize (`prepareSerializeToXmlTypeObject` / `buildContentTypeXml`)
  - content-type parse / `ContentType` model
  - FE value retrieve/serialize/validate
  - backend type APIs that read `form-definition.xml` (former `config.xml` fields included)

### 5.1 Do not conflate these extension concerns

There are four related but distinct mechanisms:

1. **Control catalog / descriptor** — what TB lists and which property form it presents when modeling a field.
2. **Control runtime** — the implementation FE renders when an author edits content.
3. **Data source catalog / descriptor vs runtime** — TB edits a DS definition, while FE must execute/interpret that definition for a consuming control.
4. **Form controller** — content-type-specific behavior (`form-controller.js`), separate from a control/DS plugin and from the server-side `controller.groovy`.

### 5.2 Legacy Type Builder: catalog and plugin discovery — removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197)

**History only.** Legacy TB (`content-types.js`) and its `site-config-tools.xml` palette / plugin-discovery flow were removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197). Those files are not on this branch. The legacy Project Tools admin console that loaded that config (`cstudio-admin/base.js`, its `mods/` tools, `/legacy-site-config`, and `LegacySiteToolsFrame`) was removed afterward; Appendix A permalinks below remain valid against `4a6b57d9`.

For the pre-removal sources and behavior, use the last commit that still had them: [`4a6b57d9`](https://github.com/craftersoftware/craftercms/tree/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components) — especially [`content-types.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js) and the legacy [`controls`](https://github.com/craftersoftware/craftercms/tree/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/controls) / [`data-sources`](https://github.com/craftersoftware/craftercms/tree/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/data-sources) trees. Current TB catalog work lives in §5.4 (`EditTypeView` + `/config/studio/ui.xml`). Details: [Appendix A](#appendix-a--legacy-fe1tb1-reference-historical-removed-in-9197) (A.1).

### 5.3 Legacy Forms Engine: runtime controls and data sources — removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197)

**History only.** Legacy FE (`forms-engine.js`) — control/DS script loading, `getPluginInfo`-based plugin transport, and Blob-backed form-controller execution — was removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197). Those files are not on this branch. The `Module` protocol itself remains in `cstudio-common/common-api.js` (see §7).

For the pre-removal runtime, use [`4a6b57d9`](https://github.com/craftersoftware/craftercms/tree/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms) — especially [`forms-engine.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js). Current FE runtime is §5.5 / §5.9 (`FormsEngine/`, `formControllers/`). Details: [Appendix A](#appendix-a--legacy-fe1tb1-reference-historical-removed-in-9197) (A.2–A.4).

### 5.4 New Type Builder: current configuration and descriptors

The current implementation **does use `/config/studio/ui.xml`**, confirmed in `EditTypeView.tsx`:

1. `fetchSiteUiConfig` fetches `/ui.xml`.
2. TB selects `widget[id="craftercms.components.ContentTypeManagement"] > configuration`.
3. It parses `controls`, `controlExclusions`, `dataSources`, and `dataSourceExclusions`.
4. Built-in property-form descriptors are compiled TypeScript under `ContentTypeManagement/descriptors/{controls,dataSources}`.
5. XML `<descriptor>` objects are normalized by `parseConfigPlugins` and used as additional/custom descriptors.

#### Expected XML shape: `descriptor/metadata` (`suffixes`, `additionalFields`, `nativeUndo`)

A custom descriptor lives on a `<control>` entry under the `ContentTypeManagement` widget in `/config/studio/ui.xml`. Its `<metadata>` declares the field-id suffixes the control owns, any **additional fields** FE must create atoms for alongside the field itself, and whether the control undoes with the browser:

```xml
<widget id="craftercms.components.ContentTypeManagement">
	<configuration>
		<controls>
			<control id="date-time">
				<icon id="@mui/icons-material/CalendarMonthOutlined" />
				<descriptor>
					<id>date-time</id>
					<!-- name, fields, sections, … -->
					<metadata>
						<suffixes>_dt</suffixes>
						<additionalFields>{id}_tz</additionalFields>
					</metadata>
				</descriptor>
			</control>
		</controls>
	</configuration>
</widget>
```

Shape rules (this is the `ui.xml` descriptor shape — not the per-field shape persisted in `form-definition.xml`, see below):

- **One element per entry, repeated for multiples.** `<additionalFields>` (and likewise `<suffixes>`) is a leaf text element; repeat it rather than comma-separating values or wrapping them in `<item>`/`<id>` children:
  ```xml
  <metadata>
  	<suffixes>_dt</suffixes>
  	<additionalFields>{id}_tz</additionalFields>
  	<additionalFields>{id}_bk</additionalFields>
  </metadata>
  ```
- **Deserialization is single-vs-array.** `deserialize` (fast-xml-parser) yields a bare `string` for one `<additionalFields>` and a `string[]` for two or more. The Redux `uiConfig` reducer (`state/reducers/uiConfig.ts`, reading `controls > control > descriptor`) normalizes both `metadata.suffixes` and `metadata.additionalFields` with `asArray` into `string[] | null`. `EditTypeView`'s `parseConfigPlugins` likewise normalizes `metadata.additionalFields` with `asArray` (`[]` when absent), so consumers of TB-parsed descriptors receive an array there; it still does **not** normalize `metadata.suffixes`. `variableValidator` still `asArray`s `meta.additionalFields` itself defensively, because a single string otherwise has no `.map` and would be spread/iterated incorrectly.
- **`{id}` is the only macro.** Each entry is a template expanded by `processAdditionalFieldMacro` (`lib/formUtils.tsx`): `{id}` is replaced with the field's own id, so `{id}_tz` on field `starts_dt` declares the additional field `starts_dt_tz`. An entry without `{id}` is used verbatim (e.g. `page-nav-order` declares `orderDefault_f`). Code descriptors declare the same thing as a plain array: `metadata: { suffixes: ['_dt'], additionalFields: ['{id}_tz'] }` (`date-time`, `expired-date`).
- **Effect.** Form bootstrap expands the templates for every field (`getAdditionalFieldsIdsFromDescriptor` in `FormsEngine.tsx` / `lib/formUtils.tsx`) and creates a value atom for each additional field id even though it is not a `contentType.fields` entry; validators also expand them so a variable name cannot collide with a sibling's additional field. A control that reads an additional field that was never declared fails at runtime — built-in `DateTime` throws when `${field.id}_tz` has no atom. Plugin controls read/write additional fields through the host's `useFieldValue` (see §5.5), not through the atom map.
- **`nativeUndo`.** A control with its own Ctrl+Z sets `<nativeUndo>true</nativeUndo>` in `<metadata>`. fast-xml-parser gives a boolean, and the `uiConfig` reducer keeps it through `...descriptor.metadata`. Code descriptors set `metadata: { nativeUndo: true }`, like the built-in text types (`input`, `textarea`, `rte`, and the other text controls). Without it, the field menu offers **Undo last change**, one step per burst of writes. The burst ends after 1 s with no writes, or when focus leaves the control from its own DOM. Focus leaving the control's popover or picker (a portal) leaves it to the 1 s timeout.
- **Do not conflate with `form-definition.xml`.** A saved form definition can carry the _expanded_ ids per field as `<additionalFields><id>date_dt_tz</id></additionalFields>` (child `<id>` elements, written by the upgrade pipeline). Studio UI does not read them: on load the root reducer (`applyCompanionFields` in `utils/additionalFields.ts`) expands the `ui.xml` control templates into `field.additionalFields` on `contentTypes.byId`, so a later `ui.xml` change wins. The repeated-leaf `<additionalFields>{id}_tz</additionalFields>` template shape above exists only in `ui.xml` descriptors (and as `string[]` in code descriptors).

**Site-config field-name postfix rules** (`form-engine/field-name-postfix` and `ignore-postfix-fields` in `/config/studio/site-config.xml`) are separate from the descriptor `<suffixes>` catalog above. When the flag is `true`, TB validates top-level field ids against each control's declared suffixes (`ContentTypeManagement/fieldNamePostfix.ts`): exemptions match the whole name exactly; required postfixes must be at the end (`endsWith`), not anywhere in the name as TB1's `indexOf` allowed. Nested fields inside repeats are not checked; the repeat itself needs `_o`. Details and TB1 contrast live on the helper comment.

Current behavior differs from the intent documented in `proposal.xml`:

- The proposal's preferred approach says code defaults should appear without configuration and XML should only add/override/exclude.
- `PickControlDialog` and `PickDataSourceDialog` currently include a built-in only when that id is present in `ui.xml`; absent config does **not** expose all code defaults.
- Descriptor override/deep-merge semantics are not implemented. Lookup precedence is also inconsistent by operation:
  - insert / open field or DS editor: code descriptor first, then config
  - commit field edits / some serialize helpers: config descriptor first, then code
- Configured `<plugin>` coordinates from `ui.xml` are copied onto newly inserted fields (`field.properties.plugin`) and data sources (`DataSource.plugin`) via `extractPluginLocatorFromConfigEntry` in `EditTypeView`.
- `EditTypeView` fetches `/ui.xml` directly via the configuration service; it does **not** read Redux `uiConfig`. Global Studio may also fetch the same file, so two parallel loads are possible.

The checked-in `ContentTypeManagement/site-config-tools.xml` is a legacy/reference artifact. It is not what `EditTypeView` fetches. Code descriptors currently list more built-ins than the legacy site-config-tools sample (e.g. `aws-file-upload`, `colorPicker`, `pages`).

#### Archetypes: protecting the main section from deletion

Archetypes are the `<objectType>` entries under `ContentTypeManagement` > `configuration` > `objectTypes` in `/config/studio/ui.xml`. `useArchetypes` reads them and `initializeTypeForCreate` copies their sections, ids included, into each new content type.

**For a section to be protected from deletion in TB, its `<id>` must be `defaultSection`:**

```xml
<objectType id="page">
  <descriptor>
    <!-- name, type, fields… -->
    <sections>
      <id>defaultSection</id>
      <title>System Properties</title>
      <fields>file-name</fields>
      <fields>internal-name</fields>
    </sections>
  </descriptor>
</objectType>
```

- Protection depends on the id, not the position. A section keeps it when reordered, and being first does not grant it.
- If an archetype has no `defaultSection`, its sections can all be deleted from the types created with it (unless one uses the legacy id below). The shipped blueprints and the 5.0 upgrade already use `defaultSection`.
- `section-0` is also protected, for types saved before sections had ids: `parseLegacyFormDefinition` gives a first section without an id that value. Do not use it in archetypes.
- Changing an archetype only affects types created afterwards. In existing types, the section `<id>` in `form-definition.xml` is what counts.
- With `extends`, a child section replaces the parent section that has the same id, so a child that redefines `defaultSection` must list all the fields it needs in it.

The check is `isMainSection` in `EditTypeView.tsx` (`handleSectionSelected`), covered by `EditTypeView.mainSection.render.test.ts`.

### 5.5 New Forms Engine: dynamic controls and the FE2 data-source runtime

#### Controls

New FE has two resolution paths in `renderControl.tsx` / `controlPluginLoader.ts`:

- built-in: static `controlMap` → React component, plus static `controlDataSourceBindings[field.type]`
- plugin field (`field.properties.plugin`): `importPlugin(locator)` → `registerPlugin` installs `descriptor.controls[field.type]` → render component + bindings. Control lookup key is **`field.type`** (not widget id). Descriptor-only: no bare React component as `default`.

Plugin bundles are cached by file URL. `registerPlugin` registers bindings for each control type key; `ControlWrapper` resolves `ControlProps.dataSources` before render. Built-in bindings stay in the static table; plugin controls ship bindings on the descriptor control entry.

The runtime control contract is `ControlProps<V>` (`value: V`, `setValue(newValue: V)`, read-only `field` and `contentType`, `readonly`, `autoFocus`, host-generated `inputId` and `labelId`, optional `dataSources`). Host helpers:

- `window.craftercms.formsEngine.dataSources` — DS module registry
- `window.craftercms.formsEngine.controls` — `apiVersion`, `getControl(type)`, `registerDataSourceBindings`, `getDataSourceBindings`, `getValueRetriever`, `getValueSerializer`, `getValidator`, `useFieldValue`, `useFormItemInfo`, `FormsEngineField`, `xmlKeys`

`ResolvedControlRenderer` wraps plugin controls in `FormsEngineField` by default, wired to the generated `inputId` / `labelId` (built-ins and Type Builder controls wrap themselves and are rendered bare). A contribution opts out with `fieldChrome: false` and wraps its input itself; `fieldSx` styles the default wrapper. The load-error placeholder wraps itself and is never wrapped twice: `controlPluginLoader` reports `fieldChrome: false` for it. Contract details and the `FormsEngineField` public props are in the plugins doc §6.

`useFieldValue(fieldId)` (`formsEngineControlsHost` in `dataSources/host.ts`; implementation in `lib/formsEngineContext.ts`) is the supported way for a plugin control to read/write a **sibling field** — typically a descriptor-declared additional field such as `{id}_tz` (date/time) or `{id}_bk` (see §5.4 for the `metadata/additionalFields` XML that declares those additional fields and gets their atoms created at bootstrap). It is a React hook returning `[value, setValue, exists]`: when the field was not initialized, `value` is `undefined`, `exists` is `false`, and `setValue` is a no-op instead of throwing — compare built-in `DateTime`, which throws on a missing `${field.id}_tz` atom. Plugins must use the host's instance (hooks/context identity), so the hook is exposed here rather than imported or bundled by the plugin:

```js
const { useFieldValue } = globalThis.craftercms?.formsEngine?.controls ?? {};
// Inside the plugin control component:
const [timezone, setTimezone, timezoneExists] = useFieldValue(`${field.id}_tz`);
```

`useFieldValue` and `FormsEngineField` on the host are stand-ins defined in `lib/lazyHostMembers.ts`, so that the host (which is part of the `craftercms` global built at Studio startup) does not pull the form implementation into the startup bundle. They are used exactly like the real ones: the first render that uses one suspends until `lib/hostMembersImpl.ts` has loaded, and every render after that uses the real implementation directly. A form that is open already has it loaded (`renderControl.tsx` imports it), so plugin controls rendered by the form never suspend; only a caller outside a form can, and it must have a `Suspense` boundary above it. Do not import the real `FormsEngineField` / `formsEngineContext` from startup code — that undoes the split.

`StableFormContext` and Jotai's `useAtom` are deliberately **not** host members: an earlier revision exposed them so plugins could reach `atoms.valueByFieldId` directly, but that leaked the atom map and a Jotai dependency to plugins. `useFieldValue` supersedes them — do not import Jotai or reach into the atoms map from plugin code.

This path is functional for plugin metadata already present in a form definition. `customControlMap` exists as an override seam used by Type Builder descriptor forms. Plugin controls may supply optional `apiVersion` (`CONTROL_API_VERSION`, currently `1`; omitted means `1`; any other value is refused by `registerPlugin` with an error naming the plugin id and the control type), `valueRetriever` / `valueSerializer` / `validator` on `ControlPluginContribution` (built-in static maps still win when they define the type). Hooks take the value first, then one context object: retriever `(value, { field })`, serializer `(value, { field, contentTypesById })`, both synchronous; validator `(value, { field, signal, siteId, getValue, item })` returning `{ valid, messages }`, possibly async. Built-in validators use the same shape and also receive the host's internal `meta` (module-private). Required/empty validation stays host-owned in `validateFieldValue`. When that integer changes: [Plugin API versioning](type-builder-forms-engine-plugins.md#10-plugin-api-versioning).

Additional current FE control gaps:

- Item/media controls group resolved actions by manager binding + intent (browse/search/upload/create). Every displayed choice retains its owning action; plugin `MenuItem`/`Dialog` actions use a standalone custom lane.

**System-field catalog vs FE2 render type:** TB palette entries `disabled` and `internal-name` are not separate FE2 control implementations. On insert, `getNewFieldFromDescriptor` applies `systemFieldsTypesMap` (`disabled` → `checkbox`, `internal-name` → `input`) and locks the field id via `systemFieldsIdsMap` / `readOnlyFieldsIds`, so new form-definitions persist the remapped built-in. Existing 4.x types may still store `<type>disabled</type>` / `<type>internal-name</type>` (TB1 blueprints offered those catalog ids). `parseLegacyFormDefinitionFields` remaps those once at load via `legacyTypeRemap` (`disabled` → `checkbox`, `internal-name` → `input`), so FE2 only sees the built-in types. `controlMap` may still list `disabled` / `internal-name` as `null` for the TB catalog ids.

`proposal.xml` sketches a `craftercms.components.FormsEngine` widget with a configurable control/validator map, but no current new-FE code path was found that reads that widget configuration.

#### Repeat item title and summary

`controls/repeatItemDisplay.ts` picks a title and summary for each repeat item from its filled child fields. `Repeat.tsx` uses the title for the list rows, their accessible names, the reorder announcements and the reorder dialog.

**Title** (up to 80 characters), first match wins:

1. An id containing `title`, `name`, `label` or `heading`. A required text field (`input`, `textarea`, `rte`) goes before the others.
2. The id `key`, as in taxonomies.
3. The first id ending in `_s` or `_t`.
4. Any other filled field.
5. Nothing found: "Item N" (localized).

Booleans are never the title, because an unset checkbox loads as `false`.

**Summary** (up to 120 characters for the whole line): `Label: value` pairs joined with ` · `, never the title field. It lists up to 3 fields, with `value` first. When the title came from rule 3 it lists up to 2, with the next `_s`/`_t` fields first.

Nested `repeat`, `label` and `uuid` fields are never shown (`hiddenControlTypes`).

**Formatting** goes through `fieldValueFormatterLookup` in `lib/fieldValueFormatters.ts`, keyed by control type. To change how a control's value reads, edit its entry there instead of branching on `field.type` in display code. A type with no entry, such as a plugin control, shows strings, numbers and booleans, and omits objects.

#### Data sources

Phase 0 of the FE2 data-source runtime now provides the extension platform under
`components/FormsEngine/dataSources/`:

- versioned `DataSourceModule`, configured `DataSourceInstance`, action, capability, selection, service, and binding contracts;
- a duplicate-safe module registry; plugin DS types load via `importPlugin` → `PluginDescriptor.dataSources` (see plugins companion §9);
- ordered field binding resolution using control metadata (`itemManager`, `imageManager`, `videoManager`, `datasource`, and RTE managers);
- built-in bindings in `controlDataSourceBindings`, plugin-control bindings from `PluginDescriptor.controls` / runtime registry;
- interface matching, explicit resolution errors, asynchronous action resolution, and `ControlProps.dataSources` injection;
- promise-based shared browse/search/upload/create services;
- public host surfaces at `window.craftercms.formsEngine.dataSources` and `.controls`;
- typed DS plugin locators with parse/serialize preservation.

The configured `DataSource` remains the form-definition record:

`{ id, type, title, interface, properties, plugin? }`

It becomes executable only after the runtime resolves its type to a registered or dynamically imported `DataSourceModule`.

Built-in `DataSourceModule`s are registered for all TB descriptors (except dead `flash-desktop-upload`, which ships as a stub). Consumers do not switch on configured DS type:

- Resolution stamps each action with a stable `actionKey` (`dataSourceId::actionId`) and its binding.
- `buildActionGroups` creates one presentation group per manager binding + intent while retaining an owner-bound `DataSourceActionChoice` for every concrete option.
- NodeSelector keeps its richer create/type/path picker, but browse/search/upload and create acceptance invoke the selected owning action. Duplicate-looking create destinations expose the contributing datasource rather than silently merging behavior.
- ImagePicker, VideoPicker, TranscodedVideoPicker, and RTE use grouped choices; custom `MenuItem`/`Dialog` actions remain standalone.
- Dropdown / CheckboxGroup use `instance.list`. Dropdown may render multiple bound list groups; CheckboxGroup follows the TB/legacy single-datasource contract and uses the first list group only.
- `createContent` resolves after the nested form saves or closes, allowing create actions to return semantic selections to the control.

Legacy item-picker summaries are now a NodeSelector presentation adapter only. They carry owner-bound choices and are not an execution contract. Metadata-only media consolidation is retired.

Datasource identity is retained at runtime by each choice but is deliberately **not yet persisted** into FE2/XB content XML. Restoring FE1's node-selector `item.datasource` round-trip is a separate compatibility change.

Unknown ids, unknown types, plugin-load failures, and interface mismatches surface as `dataSources.errors` on the field. `checkBuiltInDataSourceRegistryCompleteness()` warns in development when a TB descriptor lacks an FE module.

Type Builder copies plugin coordinates from `ui.xml` catalog entries when inserting controls and data sources; existing coordinates survive parse → edit → serialize.

By contrast, control plugin metadata is explicitly moved to `field.properties.plugin`, dynamically loaded by FE, and serialized back out.

#### Form controllers

**Status:** implemented. See **§5.9**. FE2 loads type-local `form-controller.js` when `hasJsController` is true; Type Builder edits that file separately from `controller.groovy`.

### 5.6 Old-world virtues worth preserving

These describe how FE1/TB1 worked (see [Appendix A](#appendix-a--legacy-fe1tb1-reference-historical-removed-in-9197), especially A.1–A.3).

- **Site-level discovery:** administrators can add catalog entries/plugins without rebuilding Studio.
- **Self-contained runtime manifest:** plugin coordinates are copied into `form-definition.xml`; FE can execute a type independently of the TB catalog.
- **Behavioral DS plugins:** DS behavior is encapsulated behind a loaded object/capability contract instead of centralized type switches.
- **Shared extension protocol:** built-ins and plugins use the same constructor/module lifecycle.
- **TB introspection:** one implementation declares its label, compatibility interface, properties, constraints, and suffixes.
- **Caching and failure isolation:** module caching plus explicit loaded/not-loaded tracking.

FE1/TB1 liabilities not to reproduce ([Appendix A.2](#a2-fe1-runtime-controls-data-sources-load-quirks)): global registries, YUI inheritance, script injection/Blob execution, `eval`, weakly typed method contracts, inconsistent naming, and controls reaching into DS-specific APIs.

### 5.7 Design constraints for the next extension model

Future design work should provide:

1. Separate but linked descriptors for **TB configuration UI** and **FE runtime behavior**.
2. A first-class, typed DS plugin/runtime contract; no switch on every concrete DS id.
3. Capability/interface matching so controls request `item`, `image`, `browse`, `upload`, etc., without knowing implementation ids.
4. Plugin coordinates preserved explicitly in the `DataSource` model and XML round-trip.
5. A registry populated from code defaults + `ui.xml` additions/overrides/exclusions, with deterministic precedence.
6. Extension seams for control rendering **and** associated validators/retrievers/serializers.
7. Explicit form-controller lifecycle hooks designed for React/state semantics.
8. Compatibility/migration rules for existing form definitions and FE1 plugins (FE1 control classes are not React-compatible; see the [Appendix A.5 parity map](#a5-fe1-to-fe2-parity-map)).

### 5.8 Plugin packaging and modern Studio runtime

Detailed companion: [`type-builder-forms-engine-plugins.md`](type-builder-forms-engine-plugins.md).

Keep three mechanisms distinct:

1. A **project plugin package** (`craftercms-plugin.yaml` + `authoring/`) copies assets into a site and may auto-wire XML configuration.
2. A **modern Studio UI plugin bundle** exports a `PluginDescriptor`; `Widget`/`plugin.ts` imports it and registers widgets, locales, scripts, and stylesheets.
3. An **FE control/DS plugin** is selected by TB and persisted in `form-definition.xml`; FE1 loaded a YUI class ([Appendix A.3](#a3-plugin-transport-getplugininfo-and-the-controlpluginname-gotcha)), while FE2 loads it through `importPlugin` and expects a `PluginDescriptor` whose `controls[field.type]` entry supplies the React component (§5.5).

Important findings:

- The public FE control/DS plugin docs still describe the FE1 `CStudioForms`/`CStudioAuthoring.Module.moduleLoaded` contract ([Appendix A.3](#a3-plugin-transport-getplugininfo-and-the-controlpluginname-gotcha)). FE1 itself was removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197).
- `form-control` / `form-datasource` package installation writes the plugin element into the `ui.xml` catalog (`ContentTypeManagement` `controls` / `dataSources`). TB1 read the same kind of element from `site-config-tools.xml` ([Appendix A.1](#a1-tb1-catalog-and-plugin-discovery)).
- New FE control and DS plugins load through `importPlugin` / `PluginDescriptor.controls` and `.dataSources` (not the widget registry).
- FE2 control/DS plugins use `PluginDescriptor`; form controllers do **not** (see §5.9).
- The local `authoring-ui-plugin-examples` `component-library` is the representative modern bundle/build pattern.
- Package id, asset locator, runtime `PluginDescriptor.id`, widget id, and FE type/name are separate identities and must not be conflated.
- A project plugin can deliver content types and a type-local `form-controller.js`; FE2 still loads that file by type identity, not via `importPlugin`.

### 5.9 FE2 form-controller design (decided)

Form controllers stay **content-type-local**, not catalog plugins. They are siblings of `form-definition.xml` / `controller.groovy`, gated by `<controller>true</controller>` → `contentType.hasJsController`.

#### Why not `PluginDescriptor`

Controls and data sources are reusable types selected from a TB catalog and referenced from many forms. A form controller is authored for **one** content type, lives in that type’s folder, and has no catalog entry. Reusing `importPlugin` would invent fake plugin coordinates for a single type-scoped script and conflate two extension kinds.

A project plugin may still _ship_ a content type folder that includes `form-controller.js`; installation copies the type. Runtime loading remains “fetch this type’s controller file,” not “resolve a plugin locator.”

#### File & gate

| Piece        | Contract                                                                                                                                     |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Flag         | `hasJsController` / serialized `<controller>true\|false</controller>`                                                                        |
| Path in site | `/config/studio/content-types/{contentTypeId}/form-controller.js`                                                                            |
| Fetch API    | Existing authenticated endpoint: `/studio/api/2/configuration/content_types/{site}/form_controller?contentTypeId=…` (`getFormControllerUrl`) |
| When to load | Form bootstrap, only if `hasJsController === true`                                                                                           |
| On failure   | Log + continue without controller (same soft-fail posture as FE1)                                                                            |

Do **not** use a bare `<script src>` against that API (auth token / cookies); FE1 used `getText` + Blob for the same reason, and likewise soft-failed ([Appendix A.4](#a4-fe1-form-controllers)).

#### Module format (FE2 only)

Export an ESM module. Default export (or named `formController`) is a `FormController` object — **not** a YUI class and **not** a `PluginDescriptor`.

All hooks may be sync or async. Host always `await`s them. Contract version: [Plugin API versioning](type-builder-forms-engine-plugins.md#10-plugin-api-versioning).

```ts
type MaybePromise<T> = T | Promise<T>;
type FormControllerMode = 'create' | 'edit';
type FormControllerSaveResult = boolean | { ok: boolean; message?: string };

interface FormController {
	/** Currently `1`. Missing counts as `1`. */
	apiVersion?: 1;
	/**
	 * Called once per form that owns a controller (root and embedded children), after relevance.
	 * Not called for repeat stacked forms.
	 * May return a cleanup (or a Promise of cleanup) invoked on form unmount / stack pop.
	 */
	initialize?(ctx: FormControllerContext): MaybePromise<void | (() => void)>;
	/**
	 * Return false to omit the field (or repeat definition) from the rendered form.
	 * Default true. Async allowed — host awaits before first field paint for that form.
	 * Runs before `initialize` on a read-only snapshot (see "Relevance and recursive validation").
	 * Repeat subfields are judged once by the owning form; the repeat item form reuses that result.
	 */
	isFieldRelevant?(field: ContentTypeField, ctx: FormControllerRelevanceContext): MaybePromise<boolean>;
	/**
	 * Return false / `{ ok: false }` / rejected promise to veto save.
	 * `{ ok: false, message }` shows `message` to the author.
	 * Called in `useSaveForm` after client validation snapshot, before XML write.
	 * Not invoked for repeat item commits.
	 */
	onBeforeSave?(ctx: FormControllerContext): MaybePromise<FormControllerSaveResult>;
}

// form-controller.js
export default {
	apiVersion: 1,
	async initialize(ctx) {
		/* may await; optional cleanup return */
	},
	async isFieldRelevant(field, ctx) {
		return true;
	},
	async onBeforeSave(ctx) {
		return true;
	}
};
```

**Async notes:**

- `initialize` and `onBeforeSave` **must** support async (minimum bar).
- `isFieldRelevant` is also async-capable for consistency; if any field check returns a Promise, the host awaits relevance for the whole form (or section batch) before rendering fields — show the normal form loading state until settled.
- Rejected promises: treat like failure — log, soft-fail for `initialize` / relevance (field stays visible / no controller), veto save for `onBeforeSave`.

**FE1 scripts are not loadable** ([Appendix A.4](#a4-fe1-form-controllers)). They register via `CStudioAuthoring.Module.moduleLoaded('{typeId}-controller', Class)` and extend `CStudioForms.FormController`. Same migration stance as FE1 DS → `DataSourceModule`: rewrite to the FE2 export. No dual-loader in v1 of this feature.

#### Example

```js
/**
 * FE2 form-controller example (ES module).
 *
 * This is a content-type-local file, not a PluginDescriptor.
 * Place it at:
 *   /config/studio/content-types/{contentTypeId}/form-controller.js
 * and set <controller>true</controller> (hasJsController) on the type.
 *
 * Export a FormController as the default export (or named `formController`).
 * The host fetches the authenticated form_controller API and Blob-imports this
 * file. Do not register via craftercms.define / importPlugin.
 * Blob import has no module base path: keep this a single standalone file.
 * Relative imports are not supported — bundle any dependencies into this file.
 *
 * Host context (ctx) — no React, no DOM:
 *   getValue / getValues / setValue  (dotted paths into repeats)
 *   getField(fieldId)
 *   onFieldChange(listener) → unsubscribe
 *   fieldChanges — read-only stream of { fieldId, value }
 *   notify(message, severity?)
 *   siteId, contentType, path, mode ('create' | 'edit'), isEmbedded, readonly
 *
 * Other content types: craftercms.getStore().getState().contentTypes.byId
 */

export default {
	apiVersion: 1,

	initialize(ctx) {
		const unsubscribe = ctx.onFieldChange((fieldId, value) => {
			if (fieldId === 'title_s') {
				ctx.notify(`Title is now ${value ?? ''}`, 'info');
			}
		});
		return unsubscribe;
	},

	isFieldRelevant(field, ctx) {
		// Hide a legacy field on new items. Runs before `initialize`, on a read-only
		// snapshot of the values as loaded: no setValue/onFieldChange/notify/readonly, and
		// nothing `initialize` set up. Parent validation of an unopened embedded component
		// uses the same snapshot (in `edit` mode). A commit keeps this session's result,
		// so a field hidden here stays hidden for the parent. Decide from these inputs only.
		// Repeat subfields are judged once by the owning form — you cannot tell which repeat item is open. A repeat
		// subfield is addressed as `<repeatFieldId>.<subFieldId>` on the deny-list.
		// `file-name` and `internal-name` are never offered here; save requires them.
		if (field.id === 'legacyId_s' && ctx.mode === 'create') {
			return false;
		}
		return true;
	},

	async onBeforeSave(ctx) {
		if (!ctx.getValue('agree_b')) {
			return { ok: false, message: 'You must agree before saving.' };
		}
		return true;
	}
};
```

#### Where the file lives and how FE2 loads it

**On disk (site repo):**

```text
/config/studio/content-types/{contentTypeId}/form-controller.js
```

Example: `/config/studio/content-types/page/home/form-controller.js`.

That is the authoring artifact TB creates/edits. It is **not** under `static-assets/plugins/…` and is **not** fetched with `buildFileUrl` / `importPlugin`.

**Over the network:** Studio serves that file only through the authenticated configuration API (so the browser call includes session/auth):

```text
GET /studio/api/2/configuration/content_types/{site}/form_controller?contentTypeId={contentTypeId}
```

Helper: `getFormControllerUrl(site, contentTypeId)` in `services/contentTypes.ts` (`getFetchLegacyFormControllerUrl` is a deprecated alias). Body is the raw JS source of `form-controller.js`.

**In FE2 code:**

| Piece     | Location                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Module    | `FormsEngine/formControllers/` — `types`, `loader`, `runtime`, `relevance`, `fieldPaths`, `host`, `stub`                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Call site | Form bootstrap in `FormsEngine.tsx` / `FormBootstrap` (where content type + value atoms are already known), **before** field render                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Relevance | `attachFormController` stores an `irrelevantFieldPaths` deny-list; FormOrchestrator / ToC / save snapshot exclude those paths                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Save      | `lib/useSaveForm.tsx` before `buildContentXml` / write                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Types     | `FormController` / `FormControllerContext` / `FormControllerRelevanceContext` / `FormFieldChange` in `formControllers/types.ts`. Their TSDoc is the authoritative contract: there is no doc generator, and `build:tsc` copies the comments into the emitted `.d.ts` files. These types are not re-exported from the package entry point, so editors show the comments only where they resolve the deep path; a blob-imported `form-controller.js` gets no type information from them. Change the contract in that TSDoc first, then keep this section in step. |

**Load sequence:**

1. Form opens; content type is available. If `!contentType.hasJsController` → skip (no network call).
2. Loader calls the form_controller API for `{ siteId, contentTypeId }` (cache hit → reuse).
3. Response text → `Blob` (`application/javascript`) → object URL → `import(/* @vite-ignore */ blobUrl)` as ESM → revoke URL. The Blob URL has no module base, so `form-controller.js` must be one standalone file. Relative imports are unsupported; bundle dependencies into that file.
4. Resolve `module.default ?? module.formController`; validate `apiVersion` (`1` or missing-as-1). Rules: [Plugin API versioning](type-builder-forms-engine-plugins.md#10-plugin-api-versioning).
5. Cache by `siteId + contentTypeId` for the session. A failed load only evicts its own cache entry, so a concurrent reload is not discarded.
6. `await isFieldRelevant(field, snapshot)` per field, on a read-only snapshot of the values as loaded; store the deny-list.
7. Build the live context, `await initialize(ctx)`; keep returned cleanup on the form stack entry.
8. Later: `await onBeforeSave(ctx)` on save.

Why Blob instead of pointing `<script>` / `import()` at the API URL: that endpoint requires auth; a raw script/module request does not reliably carry the same credentials FE1 needed — hence authenticated `getText` then Blob module (same constraint as FE1’s loader, [Appendix A.4](#a4-fe1-form-controllers)).

`window.craftercms.formsEngine.formControllers.apiVersion` is the form-controller contract integer. The public host does not expose the loader. `load`, `getCached` and `clearCache` live under an undocumented `__internal` key for tests and console debugging; Studio code imports `formControllers/loader.ts` directly.

#### `FormControllerContext` (host-provided)

Give controllers a narrow API over FE2 state — do not pass the raw YUI `form` or the full Jotai store:

| Surface                                                           | Purpose                                                                                                                                                                                   |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `siteId`, `contentType`, `path`, `mode`, `isEmbedded`, `readonly` | Identity. `mode` is `'create' \| 'edit'`; `isEmbedded` is a separate axis. `path` and `readonly` are live getters.                                                                        |
| `getValues()` / `getValue(fieldId)` / `setValue(fieldId, value)`  | Read/write field atoms; dotted paths into repeats (e.g. `myRepeat.0.title_s`)                                                                                                             |
| `getField(fieldId)`                                               | Field metadata; dotted paths skip numeric (repeat index) segments                                                                                                                         |
| `onFieldChange(listener)`                                         | `listener(fieldId, value)` → unsubscribe. Fires on the value write, whether or not the field is rendered or its validation atom is read. Host also drops listeners on teardown.           |
| `fieldChanges`                                                    | Read-only stream of `{ fieldId, value }` for the same writes `onFieldChange` reports, in the order they happen. Pipe it with the `craftercms.libs.rxjs` operators. Completes on teardown. |
| `notify(message, severity?)`                                      | Snackbar (`info` \| `success` \| `warning` \| `error`)                                                                                                                                    |

`getValue` / `setValue` resolve a top-level atom id first. If none matches and the key contains `.`, they walk nested values (numeric segments = array indices). Nested `setValue` immutably updates the root atom; `onFieldChange` emits that root id. `getValues()` uses the same `file-name` atom as `getValue('file-name')`. `setValue('file-name', …)` writes both that dedicated atom and the `file-name` value atom. The XML `file-name` element and the item path can disagree at load (legacy or migrated content, a rename done outside the form, a missing element). The path wins for the form: on edit the `file-name` value atom starts from the path-derived slug, which is what the form shows and validates. Save writes `<file-name>` as the path basename (`index.xml`, `foo.xml`) and `<folder-name>` as the page folder slug (empty for home and non-pages), matching FE1, while the form atom keeps the slug. An embedded component has no path of its own: save keeps its stored `<file-name>` and writes `{objectId}.xml` only when it has none. The backend still rewrites both names on a copy collision. `originalValues['file-name']` holds the same path-derived slug, so `rollback()` of an untouched form is not a rename. A change made from `onBeforeSave` is honoured by the save path: rename detection and path construction read the filename atom after the hook returns.

**`onFieldChange` or `fieldChanges`?** Both report the same writes, in the same order, with the same values. Use `onFieldChange` for a simple per-change reaction: a callback and an unsubscribe function, no RxJS knowledge needed. Use `fieldChanges` when you want to compose changes with `craftercms.libs.rxjs` operators: `filter` by field, `debounceTime`, `distinctUntilChanged` on the mapped value, `switchMap` to cancel stale async work, combine with other streams (`combineLatest`, `merge`), or stop with `takeUntil`. Both fire for writes made through `setValue`, so a controller that writes to the field it observes can loop. Break the cycle with a `filter` on the field id or a value-level `distinctUntilChanged`: a bare `distinctUntilChanged()` on the changes never skips anything, because each `FormFieldChange` is a new object (use `map((change) => change.value)` first, or a comparator such as `(a, b) => a.fieldId === b.fieldId && Object.is(a.value, b.value)`). The TSDoc on `onFieldChange`, `fieldChanges` and `FormFieldChange` in `formControllers/types.ts` carries the same guidance, with examples.

**`fieldChanges`.** `fieldChanges` is the same event stream as a read-only RxJS observable, for controllers that want to debounce, filter or combine changes. It is cold, so each subscription is independent, sees only later writes (no replay), and never errors. The name has no `$` (plugin-facing API does not use it) and the host never hands out its internal subject: there is no `next`, `error` or `complete` to call. Every event is a `FormFieldChange { readonly fieldId: string; readonly value: unknown }`. Only that wrapper is frozen (shallow): `value` is the value the form holds, by reference, so treat it as read-only and write with `setValue`. `value` is read synchronously when each subscriber is notified, exactly as `onFieldChange` does (not captured once per write). If an earlier subscriber writes the same field during delivery, the nested change is delivered first and later subscribers then receive the newer value for the outer event too (they see it twice), so filter by field or compare values when that matters. An operator that delays delivery hands you the value as of the notification; call `ctx.getValue(fieldId)` for the latest. A nested `setValue` reports the root field id. Unsubscribing stops delivery. Tearing the form down (stack pop, unmount, replacement attach, failed `initialize`) **completes** every subscriber. A pipeline of pass-through operators (`filter`, `map`, `take`...) ends then, but an operator holding an inner observable (`switchMap`, `concatMap`, `mergeMap`, `exhaustMap`) completes only once that inner settles, so in-flight work keeps running: keep the `Subscription` and unsubscribe it in the cleanup `initialize` returns (the host runs it right after completing subscribers). A buffering operator such as `debounceTime` emits its pending value on completion, and a `setValue` from that last delivery is ignored with a warning. A subscription made after teardown completes immediately and warns. The `isFieldRelevant` context has no live form, so there `fieldChanges` (declared on `FormControllerRelevanceContext`) completes immediately and never emits. The addition is backward compatible, so `FORM_CONTROLLER_API_VERSION` stays `1`.

```js
const { debounceTime, filter, map, distinctUntilChanged } = craftercms.libs.rxjs;

export default {
	initialize(ctx) {
		// Runs 400ms after the author stops typing in the title. It never writes to `title_s`, so it
		// cannot feed itself, and it ends by itself when the form closes (no `switchMap`, so no inner work).
		ctx.fieldChanges
			.pipe(
				filter((change) => change.fieldId === 'title_s'),
				debounceTime(400),
				map((change) => String(change.value ?? '')),
				distinctUntilChanged()
			)
			.subscribe((title) => ctx.setValue('internal-name', title));
	}
};
```

Internally the host emits on the form's `fieldUpdates$` subject, and the controller bridge turns each event into a `FormFieldChange`. That subject carries a `FieldUpdate` object, declared once in `lib/formsEngineContext.ts`:

```ts
export interface FieldUpdate {
	readonly fieldId: string;
}
```

It is internal (the Type Builder form uses the same type), not part of the controller API. It holds the id only, with no `value` or `previousValue`: subscribers read the current value from the field's atom. Carrying an object rather than a bare string lets the event grow later without changing every subscriber.

Look up other content types via the `craftercms` global (`craftercms.getStore().getState().contentTypes.byId`), not the form context.

Controllers must not import React or reach into DOM for field visibility; relevance is declarative via `isFieldRelevant`.

**Relevance / validation:** only fields the controller explicitly rejects are hidden. Those fields are excluded from the validity snapshot (so a hidden required field does not force a draft save) but their values still serialize for XML round-trip. Atoms the hook never saw (descriptor additional fields, `folder-name`, …) stay validated. The save-minimum fields (`file-name`, `internal-name`) are never offered to `isFieldRelevant`, because the save path requires them regardless of visibility.

#### Relevance and recursive validation

`isFieldRelevant` has one contract for every form. It runs **before** `initialize` and receives a `FormControllerRelevanceContext`: `siteId`, `contentType`, `path`, `mode`, `isEmbedded`, plus `getValues` / `getValue` / `getField` over a snapshot of the values as loaded. There is no `readonly`, and nothing `initialize` sets up is visible. Writes, listeners and notifications are not part of the type; untyped calls to `setValue`, `onFieldChange` or `notify` are ignored with a warning. One factory (`createRelevanceContext`) builds this context when a form opens and when a parent validates a component that has not been opened this session.

Relevance is bootstrap-only: it is not run again when values change. An embedded commit keeps that session's deny-list on the values object the parent stores (`rememberCommittedRelevance`). Parent validation uses the list, so a field the child hid — because of the values as loaded, or because the form was in `create` mode — stays out of the parent's validity check after commit. The list is a WeakMap entry, not a field, so spread and the XML serializer never write it. It applies only to the controller object that produced it. Saving `form-controller.js` loads a new controller, and the component is judged again.

An existing component with no stored list (loaded from XML, or just opened) is judged in `edit` mode with `isEmbedded: true`, and `path` is the containing item's path. Opening it starts a new session: the stored list is dropped, and the verdict cached for that value object is what both the form and the parent use until the next commit.

The deny-list stores qualified paths, not bare ids:

- A top-level field is its id (`heroImage_s`).
- A repeat subfield is `<repeatFieldId>.<subFieldId>` (`features_o.title_s`). The same subfield id can be hidden in one repeat group and shown in another.

The owning form resolves top-level fields and one level of repeat subfields in a single pass, then bumps `relevanceVersion` so validation atoms created during bootstrap recompute. A repeat item form does not call `isFieldRelevant` again; it copies that deny-list. Deeper nesting (a repeat inside a repeat) is not addressed individually.

`repeatGroupValidator` and `nodeSelectorValidator` skip rejected children and still enforce occurrence and size constraints. An embedded component is resolved against **its own** content type's controller. One committed from an open form this session reuses that session's deny-list. One that was never opened is judged through the same snapshot context, in `edit` mode. Fresh results are memoised per controller object, then per component value identity (values update immutably), then per item path. Saving `form-controller.js` clears the loader cache, the next load yields a new controller object, and its `isFieldRelevant` runs again even for unchanged components. Offered fields come from the same collector the owning form uses (top level plus one repeat level). A relevance failure during that validation fails open and is only logged — a snackbar here would fire on every revalidation.

**Lifecycle (repeat vs embedded):**

- An **embedded child is its own form**: own controller (gated on its own `hasJsController`), own context, `initialize`, and `onBeforeSave`.
- A **repeat item is part of the parent form**: no context, no `initialize`, no `onBeforeSave`. Its visible fields come from the owning form's deny-list. Nested repeats skip other repeat entries and stop at the nearest non-repeat form. If that form has no controller context, the host does not use a further ancestor's controller.

Caveats: `isFieldRelevant` cannot tell _which_ repeat item is being resolved (FE1 could not either, [Appendix A.4](#a4-fe1-form-controllers)). While a repeat item form is open, the parent's repeat atom still holds pre-commit values, so `getValue('myRepeat.0.title_s')` reads stale until the item is saved back.

The host registers the form's controller state before calling `initialize`, so listeners handed out through `onFieldChange` are torn down, and `fieldChanges` subscribers completed, immediately on stack pop, unmount, or a replacement attach — including while `initialize` is still pending. A cleanup returned by an `initialize` that resolves after disposal is invoked once and does not replace the newer state. Once disposed, the context refuses further host calls: `onFieldChange` returns a no-op unsubscribe without subscribing, a `fieldChanges` subscription completes immediately, and `setValue` and `notify` are ignored (all four warn), so a late `initialize` cannot reach the form that replaced it. A failed `initialize` disposes that context before the stack entry drops it, with the same teardown as a stack pop. The identity check stays, so the failure cannot clear a controller a replacement attach already installed. There is no cancellation signal for other async work the controller started itself (timers, fetches); controllers that keep working after `initialize`'s first `await` should still guard that work.

#### Integration points in FE2

| Hook                      | Where                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Load + `await initialize` | New loader called from `FormsEngine` / `FormBootstrap` after atoms exist and relevance is resolved, before field render                                                                                                                                                                                             |
| Cleanup                   | Form unmount / stack pop                                                                                                                                                                                                                                                                                            |
| `await isFieldRelevant`   | When mapping `contentType.sections` → visible fields (same place FE already strips `file-name` for embeds); wait before paint if any check is async                                                                                                                                                                 |
| `await onBeforeSave`      | `useSaveForm`, after the validity snapshot. A hidden invalid field or a cannot-proceed result returns before this hook and before plugin preload. A save that continues may re-read validity after the hook only to refresh the draft flag, then builds XML and writes. A veto restores the submitting UI and stops |

#### TB companion

1. **Form Controller** property edits/creates `form-controller.js`. On Save (and on Delete) it also writes `<controller>true|false</controller>` on the saved form-definition and updates the in-memory content type, so FE2 follows the file even if pending Type Builder edits are discarded. The Type Builder draft flag is committed only after that write succeeds; a failed write leaves the previous draft value. `setJsControllerEnabled` returns `false` only when the form-definition is missing (unsaved type); that draft flag is still kept for the type's first save. Errors while writing an existing definition propagate and are not returned as `false`. JavaScript delete removes `form-controller.js` only after that call succeeds: `true` means the saved flag is now false, `false` means there was no definition to update. A write failure does not remove the file. If the flag write succeeds and the file delete then fails, the controller stays disabled and the field shows that the file is still there so delete can be retried. Edit and Delete are disabled while a flag write, existence check, or delete is in flight. A flag write that lands is also applied to the Type Builder working copy (`TypeControllerFlagContext`), because the code editor can be minimized and saved after the type properties form closed; otherwise a later type save would write the old `<controller>` back. Rollback and the XML diff start from that persisted flag, not from the type as it was opened. Writes to one type's form-definition go through `queueFormDefinitionWrite` (`services/contentTypes.ts`), keyed by site and type: the `<controller>` write, template associate/dissociate, and the Type Builder save. Each one fetches the document, or builds its XML, only when the previous write has settled, so a type save started while a flag write is in flight carries the new flag instead of overwriting it. Writers outside these helpers (e.g. editing the XML in site configuration) are not coordinated. Groovy delete only removes `controller.groovy`.
2. **Groovy Controller** is a separate type property (server-side `controller.groovy`); existence is resolved by path check, not a serialized flag.
3. Header shortcuts were removed — the properties form is the single UI for both files (edit + delete).
4. `FORM_CONTROLLER_JS_STUB` seeds new `form-controller.js` in the code editor (`isNew`). The worked example is earlier in this section.

#### Non-goals (initial)

- Registering form controllers on `PluginDescriptor`
- Auto-adapting FE1 `moduleLoaded` controllers ([Appendix A.4](#a4-fe1-form-controllers))
- Running controller code in the Type Builder virtual forms themselves
- Persisting controller source inside `form-definition.xml`

---

## 6. Local reference site

Site id/path: `crafterqai` sandbox under 4.x authoring data (path above).

Useful examples:

- Component type with thumbnail: `.../content-types/component/3ColFeatureGrid/`
- Page content: `.../site/website/.../index.xml`
- Matches samples’ `3ColFeatureGrid` / freeForm-style pages

When validating XML shape changes, compare a live type folder + a saved content item side-by-side with `samples/`.

---

## 7. Agent operating guide

### Recommended workflow for multi-agent / multi-session work

1. **Canonical context = this markdown file** (versioned in repo). Not a Canvas: canvases are great for one-off visual analysis, poor as a shared durable backbone.
2. **Thin Cursor rule** (`.cursor/rules/type-builder-forms-engine.mdc`) auto-attaches on TB/FE globs and tells the agent to read this doc first.
3. **Start every new agent** with an explicit pointer, e.g.
   `Read docs/type-builder-forms-engine.md, then <task>. Update the Progress / Open decisions sections when done.`
4. **One concern per agent/PR** when possible (e.g. “FE NodeSelector save path” vs “drop config.xml backend contract”). Cross-cutting XML schema work should land decisions here before large implementations.
5. **After durable discoveries**, append to _Progress_ or _Open decisions_ in the same change set (or immediately after). Do not rely on chat transcripts alone.
6. Optional later: split a `docs/tb-fe-decision-log.md` if this file grows past ~easy skim; keep this file as the map + current state.

### When editing

- Prefer next React modules. Legacy YUI TB/FE sources are gone from the tree (see §2 / §5.2 / §5.3 history pointers and [Appendix A](#appendix-a--legacy-fe1tb1-reference-historical-removed-in-9197)); use them only as historical reference.
- Match existing patterns (MUI, react-intl, RxJS services, Jotai in FE).
- Avoid drive-by refactors outside the task.

### Quick “where do I look?”

| Question                            | Start here                                                                                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Author form shell / save / stack    | `FormsEngine/FormsEngine.tsx`, `lib/useSaveForm.tsx`, `lib/formUtils.tsx`                                           |
| Form controller                     | `FormsEngine/formControllers/` (`types`, `loader`, `runtime`, `host`, `stub`)                                       |
| Control rendering                   | `lib/renderControl.tsx`, `lib/controlMap.ts`, `controls/*`                                                          |
| Legacy module protocol              | `cstudio-common/common-api.js` (`Module`)                                                                           |
| New FE DS interpretation            | `FormsEngine/dataSourceHooks/*`                                                                                     |
| Content XML in/out                  | `lib/valueRetrievers.ts`, `lib/valueSerializers.ts`                                                                 |
| Item reads, subscriptions           | `lib/formItem.ts`, `lib/useFormEntryWiring.ts`, "FE2 subscription rules" (§2)                                       |
| Type list / edit UI                 | `ContentTypeManagement.tsx`, `components/EditTypeView.tsx`                                                          |
| New TB catalog configuration        | `EditTypeView.tsx` (`fetchSiteUiConfig`), `/config/studio/ui.xml`                                                   |
| Type XML out                        | `ContentTypeManagement/utils.ts` (`prepareSerializeToXmlTypeObject`)                                                |
| Control property forms              | `descriptors/controls/*`, `TypeBuilderFormsEngine.tsx`                                                              |
| form-definition (post-config merge) | `commonDescriptors.ts` (Allowed Destinations), `ContentType.ts` serialize types, `content-type-merge-v5.0.0.2.xslt` |
| Plugin packaging / runtime          | `docs/type-builder-forms-engine-plugins.md`, `services/plugin.ts`, `components/Widget/Widget.tsx`                   |
| Plugin / listing design             | `proposal.xml`, `samples/site-config-tools.xml`                                                                     |

---

## 8. Open decisions / known constraints

Separate **completed design decisions** (`[x]`) from **remaining implementation / validation** (`[ ]`).

### Completed design decisions

- [x] Define a typed dynamic DS runtime/plugin contract; current FE consumers hard-code DS ids in hooks. → `DataSourceModule` + actions/capabilities; controls consume `ControlProps.dataSources`.
- [x] Preserve DS plugin metadata in the model, new-TB insertion, and XML serialization.
- [x] **Single plugin model for FE data sources** — `PluginDescriptor.dataSources` registered by `registerPlugin`; `loadDataSourceModule` demand-loads via `importPlugin` only.
- [x] **Single plugin model for FE controls** — `PluginDescriptor.controls` registered by `registerPlugin`; `controlPluginLoader` demand-loads via `importPlugin` + `field.type` lookup. See [`fe2-control-plugin-single-model-implementation.md`](fe2-control-plugin-single-model-implementation.md).
- [x] **Form-controller design + implementation** — type-local FE2 ESM (`FormController` hooks), fetch via form_controller API, not `PluginDescriptor`. See §5.9. Repeat items are part of the parent form; embedded children are their own form.
- [x] **Control-plugin ownership** — after `importPlugin()`, ownership is validated against loaded `PluginDescriptor.id` (not the form-definition locator `pluginId`). See `controlPluginLoader.ts`.
- [x] **Atomic FE plugin registration** — `registerPlugin` preflights all DS + control contributions before any registry commit.
- [x] **Plugin control valueRetriever / valueSerializer** — optional on `ControlPluginContribution`; registered with the control; FE preloads plugin locators at form bootstrap (parse) and again in `useSaveForm` before `buildContentXml` (covers embeds added after open)
- [x] **Retire unused built-in controls** — remove `link-input`, `link-textarea`, and `linked-dropdown` from `BuiltInControlType` / FE2 `controlMap`, DS bindings, validators/retrievers/serializers, and TB descriptors (unused; not in BPs).
- [x] **System-field control remapping** — TB does not need dedicated FE2 renderers for `disabled` / `internal-name`. On insert, `systemFieldsTypesMap` in `ContentTypeManagement/utils.ts` remaps `disabled` → `checkbox` and `internal-name` → `input`; `systemFieldsIdsMap` / `readOnlyFieldsIds` lock the field id (e.g. variable name `disabled`) as non-editable. At load, `legacyTypeRemap` in `parseLegacyFormDefinitionFields` remaps stored `<type>disabled|internal-name</type>` to `checkbox` / `input` (`9293`).
- [x] **Non-rendering control-map entries** — `link-input` / `link-textarea` / `linked-dropdown` retired from maps/descriptors (`7418`) and are not supported. `disabled` / `internal-name` stay TB catalog ids (`null` in `controlMap`); insert remaps via `systemFieldsTypesMap`, load remaps via `legacyTypeRemap`.
- [x] **Stacked drawer FormBootstrap remount** — drawer mounts only the top stacked form; `key` includes `stackFormCount` so the parent slot remounts when a child closes. Prep restores existing `formsStackData[stackIndex].atoms` / `itemMeta` on first mount of that instance so in-memory parent edits (e.g. NodeSelector) survive embedded create from a stacked form; reload and later prep effect runs still re-fetch.
- [x] **Plugin control valueRetriever / valueSerializer** — optional on `ControlPluginContribution`; registered with the control; FE preloads plugin locators before form parse and save.
- [x] **Plugin control validator** — optional on `ControlPluginContribution`; looked up via `getFieldValidator` after built-in `validatorsMap`; ToC uses `hasFieldValidator`. Required/empty remains host-owned.
- [x] **Field state indicator** — one component on the field label and the table of contents. An empty required field is an asterisk. A required field that is filled keeps that cue as a small asterisk on the upper-left of the state icon (check when valid, rounded warning triangle when invalid). The badge is `aria-hidden`; the tooltip and the table-of-contents name say "Required", "Required, complete", or "Required." plus the first validation message. An unchecked checkbox and an RTE with no text (for example `<p></p>`) count as empty. A control's `isValid` override applies to that label and its control only; the table of contents and the form alert follow the validation atom.
- [x] **`config.xml` → form-definition merge (5.0.0.2)** — upgrader merges and deletes `config.xml`; blueprints ship form-definition only; Studio reads form-definition. See §3.
- [x] **Allowed Destinations / paths / copy-delete deps / previewable** — available in TB2; persisted on form-definition.xml.
- [x] **Allowed Roles + unmodeled form pass-through** — [#9288](https://github.com/craftersoftware/craftercms/issues/9288) / [#9290](https://github.com/craftersoftware/craftercms/pull/9290).
- [x] **Remove unused `noThumbnail` (and related)** — [#9289](https://github.com/craftersoftware/craftercms/issues/9289) / [#9310](https://github.com/craftersoftware/craftercms/pull/9310).

### Remaining implementation / validation

- [ ] **Lib-style plugins** — eager load without dummy widgets + stable host path for `utils`. See plugins companion §9.8 items 2–3.
- [ ] Reconcile new TB's code-default catalog proposal with current `ui.xml` allow-list behavior.
- [ ] Implement/clarify descriptor merge precedence and plugin-coordinate propagation from `ui.xml` (and make lookup order consistent across insert/edit/save).
- [ ] Decide whether `EditTypeView` should consume Redux `uiConfig` instead of fetching `/ui.xml` independently.
- [ ] Define FE1 package migration: catalog `id` / `<descriptor>`, `<datasource>` vs `dataSource`, and entries already installed only in `site-config-tools.xml`. Auto-wiring for new installs targets the `ui.xml` catalog.
- [ ] Normalize plugin identity/locator vocabulary and resolve `file` vs `filename` across XML, frontend, docs, and backend.
- [ ] **S3 / WebDAV capability stubs** — All remote browse and upload modules work via `browseExternalAssets` / `uploadExternalAssets`. Remaining gap: `video-S3-transcoding` still hard-fails via `unsupportedRemoteError` until dedicated transcoding platform support exists.
- [ ] **FE2 Crafter-specific RTE plugin parity** — audit FE1 TinyMCE/Crafter plugins vs current `rteUtils` externals (`craftercms_paste`, `editform`, …) and implement missing FE2 equivalents.
- [ ] **Focused compatibility / plugin tests** — no Jest/Vitest harness in `ui/app` yet; need coverage for locator≠descriptor id, multi-control URL, registry conflicts, atomic registration failure, partial DS resolve, and TB plugin locator round-trip.
- [ ] Descriptor override strategy (proposal A deep-merge vs B full replace) — see `proposal.xml`; lean crawl→walk.
- [ ] `LegacyFormDefinition` vs `SerializeToXmlContentTypeStructure` overlap — TODOs in `ContentType.ts` about consolidating after XML changes.
- [ ] Section `id` / `color` added in TB2 — ensure round-trip and legacy compatibility.

---

## Appendix A — Legacy FE1/TB1 reference (historical, removed in #9197)

> **Historical.** This appendix describes the code at commit [`4a6b57d9`](https://github.com/craftersoftware/craftercms/tree/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components) (the last commit that still had the legacy YUI Forms Engine "FE1" and Type Builder "TB1"). **None of it exists on `develop`** since [#9197](https://github.com/craftersoftware/craftercms/issues/9197). Use it for migration and parity work only, not as a description of the current system. Every file link below is pinned to that commit; line anchors refer to that commit's version of the file.

Abbreviations: **FE1** = legacy `forms-engine.js` runtime; **TB1** = legacy `content-types.js` Type Builder; **FE2 / TB2** = the React implementations (§2 “Next”).

### A.1 TB1 catalog and plugin discovery

Verified configuration source: `/config/studio/administration/site-config-tools.xml`. At `4a6b57d9` Studio shipped a [`sample-site-config-tools.xml`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio/src/main/webapp/repo-bootstrap/global/configuration/samples/sample-site-config-tools.xml) (under `studio/src/main/webapp/repo-bootstrap/global/configuration/samples/`) whose `content-types` tool lists the `controls` and `datasources` palette; each blueprint carried its own `administration/site-config-tools.xml`.

Flow:

1. [`cstudio-admin/base.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/base.js#L40-L52) calls `lookupConfigurtion(..., '/administration/site-config-tools.xml')` and hands the result to [`buildModules`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/base.js#L104).
2. `buildModules` [loads each tool](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/base.js#L154-L157) listed in the file as `cstudio-admin/mods/<tool name>.js`. The `content-types` tool receives its own complete XML-derived `<tool>` config object (`{ config: tool }`) in [`content-types.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js).
3. [`renderContentTypeTools(config)`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L627-L629) reads `config.controls.control` and `config.datasources.datasource`.
4. Each catalog entry is resolved by `CStudioAuthoring.Utils.form.getPluginInfo` ([controls](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L794), [data sources](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L864); implementation in [`common-api.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-common/common-api.js#L6435-L6476), see A.3):
   - built-in control: `/static-assets/components/cstudio-forms/controls/<name>.js` (`CStudioAuthoring.Constants.CONTROL_URL`)
   - built-in DS: `/static-assets/components/cstudio-forms/data-sources/<name>.js` (`CStudioAuthoring.Constants.DATASOURCE_URL`, both constants in [`common-api.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-common/common-api.js#L266-L267))
   - plugin: `/studio/1/plugin/{siteId}/file?type=…&name=…&filename=…` assembled from `type`, `name`, `filename` and optional `pluginId`, all as query parameters (FE2 builds the path form instead, see `buildFileUrl` in `services/plugin.ts`)
5. `CStudioAuthoring.Module.requireModule` ([`common-api.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-common/common-api.js#L424-L459)) injects the script, waits for `moduleLoaded(prefix, Class)`, and caches the class globally in `loadedModules`.
6. TB1 instantiates a fake control/DS ([control](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L804), [data source](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L874)) to introspect behavior:
   - controls: `getName`, `getLabel`, `getSupportedProperties`, `getSupportedConstraints`, `getSupportedPostFixes`, etc.
   - data sources: `getName`, `getLabel`, `getInterface`, `getSupportedProperties`.
7. Dragging an item into a type copies its executable object's defaults plus the catalog's `<plugin>` metadata into the in-memory form definition ([field](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L3131-L3132), [data source](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L3077-L3078)). Saving writes that plugin declaration into `form-definition.xml` ([field](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L3721-L3735), [data source](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L3879-L3893)).

`site-config-tools.xml` is therefore primarily the **legacy TB palette/catalog**, not the legacy FE's runtime registry. It chooses what TB offers and provides the plugin coordinates TB persists into the type.

### A.2 FE1 runtime: controls, data sources, load quirks

The type's `form-definition.xml` is the runtime manifest.

#### Controls

For every field, [`_renderField`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2777):

1. Calls `getPluginInfo(field, CONTROL_URL, 'control')` ([L2797](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2797-L2801)).
2. Resolves either the built-in script from `field.type` or the plugin URL from `field.plugin`.
3. Obtains the constructor through the global module registry.
4. Instantiates a control with the common constructor contract: `(fieldId, form, section, properties, constraints, readOnly, pencilMode)` ([L2821](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2821-L2829)).
5. Calls `initialize`, then sets the model/default value.

Plugin controls and built-ins participate in essentially the same runtime protocol. The plugin declaration travels with the field, so FE1 does not need the original TB catalog to execute it.

#### Data sources

Before fields render, [`_loadDatasources`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2206) iterates `form.definition.datasources`, dynamically loads each built-in/plugin class, instantiates it as:

`new DataSourceClass(datasourceId, form, properties)`

and registers the object in `form.datasourceMap[id]`. It publishes `/datasource/loaded` for controls waiting on an asynchronous DS ([L2247-L2249](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2247-L2249)).

The base [`CStudioFormDatasource`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L103-L154) is intentionally small (`getInterface`, `getName`, `getLabel`, `getSupportedProperties`, path macro processing). Concrete DS objects expose operational capabilities consumed by controls, for example:

- item DS: `getList(callback)` (e.g. `key-value-list`, `configured-list`) and sometimes `add(control)` (e.g. `shared-content`)
- media/repository DS: browse/upload/search-specific methods
- `getInterface()` (`item`, `image`, `video`, `audio`, …) lets TB filter compatible DS choices

This is dynamic but not a perfectly uniform abstraction: controls still know capability methods and some DS families. Its key virtue is that behavior lives on the loaded DS object instead of in a central switch over every DS type.

Load-mechanism quirks (FE1):

- **built-in controls** go through `requireModule`; **plugin controls** are loaded with a dynamic ``import(`/studio${pluginInfo.path}`)`` and then read back from `Module.loadedModules` ([L2921-L2930](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2921-L2930))
- **data sources** (built-in and plugin) load via `jQuery.getScript` (or the cached module) rather than the control path ([L2265](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2265))
- the TB1 palette always uses `requireModule` for both

### A.3 Plugin transport (`getPluginInfo`) and the `control.plugin.name` gotcha

`getPluginInfo` is shared by TB1 and FE1. A declaration contains:

- `type`
- `name`
- `filename`
- optional `pluginId`

Built-ins resolve to `<CONTROL_URL | DATASOURCE_URL><name>.js` with module prefix `cstudio-forms-controls-<name>`; plugins resolve to the `getPluginURL` endpoint (`/1/plugin/{siteId}/file`, served under `/studio`, with the coordinates above as query parameters) with the module prefix set to the plugin's `name` ([`common-api.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-common/common-api.js#L6435-L6476), [`getPluginURL`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-common/common-api.js#L2841)).

The plugin script must register that expected module prefix through `CStudioAuthoring.Module.moduleLoaded`. Missing coordinates are reported (`getPluginError`, [`common-api.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-common/common-api.js#L6479)); loaded modules are cached.

TB1 availability checks for plugin controls compare against `control.plugin.name` (not the outer `<name>`) ([`content-types.js`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-admin/mods/content-types.js#L1525-L1526)), so palette identity and persisted `field.type` must stay aligned.

### A.4 FE1 form controllers

FE1 loads `/content-types/<type>/config.xml` in [`LoadFormConfig`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L3327); when `<controller>true</controller>`:

1. It fetches the type's `form-controller.js` through the authenticated form-controller API (`getFetchLegacyFormControllerUrl` + `getText`).
2. It executes the returned script through a Blob-backed `<script>` ([L3349-L3355](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L3349-L3355)).
3. The script must register `${formId}-controller` with `CStudioAuthoring.Module.moduleLoaded`; FE1 reads it back from `loadedModules` ([L3359](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L3359-L3361)).
4. FE1 constructs it (`new customControllerClass()`, [L1234](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L1234)) and `CStudioForm` calls `initialize(form)` ([L588-L593](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L588-L593)).
5. `isFieldRelevant(field)` can suppress fields/repeats ([`_renderField`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2788), [`_renderRepeat`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L2385)). It receives only the field (or repeat) definition, so it cannot tell which repeat item is being rendered.
6. `onBeforeSave()` can manipulate/validate state and veto save by returning a falsy value ([L1481](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L1481)).

Controllers extend the default [`CStudioForms.FormController`](https://github.com/craftersoftware/craftercms/blob/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components/cstudio-forms/forms-engine.js#L160-L186). Any load failure is logged and the form proceeds as if no controller existed.

This is distinct from `controller.groovy`, which is a server-side content-type controller. FE2's replacement is §5.9.

### A.5 FE1 to FE2 parity map

| Concern                                 | FE1 / TB1 (at `4a6b57d9`)                                                                                   | FE2 / TB2 (current)                                                                                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TB palette / catalog                    | `administration/site-config-tools.xml` → `content-types` tool (A.1)                                         | `/config/studio/ui.xml` → `craftercms.components.ContentTypeManagement` widget + code descriptors (§5.4; `EditTypeView.tsx`, `descriptors/`)              |
| Control property-form introspection     | fake instance: `getSupportedProperties` / `getSupportedConstraints` / `getSupportedPostFixes`               | compiled descriptors + XML `<descriptor>` with `metadata.suffixes` / `additionalFields` (§5.4)                                                            |
| Control runtime                         | YUI control class registered with `moduleLoaded` (A.2, A.3)                                                 | React component in `PluginDescriptor.controls[field.type]` (`ControlPluginContribution`), built-ins in `controlMap` (§5.5)                                |
| Data source runtime                     | DS object in `form.datasourceMap[id]` (`getList`, `add`, …)                                                 | `DataSourceModule` (`FormsEngine/dataSources/types.ts`) from the registry, injected as `ControlProps.dataSources`; consumers in `dataSourceHooks/` (§5.5) |
| Plugin coordinates in `form-definition` | `field.plugin` / `datasource.plugin` `{ type, name, filename, pluginId }`                                   | `field.properties.plugin` / `DataSource.plugin`, preserved on round-trip (§5.5)                                                                           |
| Plugin transport                        | `getPluginInfo` URL (`/studio/1/plugin/{siteId}/file?type&name&filename`)                                   | `importPlugin(site, type, name, file)` in `services/plugin.ts` (same endpoint, path form) → `registerPlugin` (§5.8, plugins doc)                          |
| Type-local form controller              | Blob `<script>` registering `${formId}-controller`; `initialize` / `isFieldRelevant` / `onBeforeSave` (A.4) | ESM `FormController` in `FormsEngine/formControllers/` (§5.9); FE1 scripts must be rewritten                                                              |

---

## 9. Progress log

Keep newest first. One short bullet per meaningful session.

- **2026-12-28** — [#9371](https://github.com/craftersoftware/craftercms/issues/9371): better default title and summary for repeat rows. The title guess covers more ids, the summary has labels and no longer repeats the title, and values are formatted per control (`lib/fieldValueFormatters.ts`). The configurable `itemTitle` / `itemSummary` properties and their Type Builder controls are not part of this change. See "Repeat item title and summary" in §5.5.
- **2026-12-16** — [#9655](https://github.com/craftersoftware/craftercms/issues/9655) (B16): plugins can read the item a form edits. `craftercms.formsEngine.controls.useFormItemInfo()` and the plugin validator's `ctx.item` give a frozen `{ path, pathInSite, mode }` (`FormItemInfo`, lib/formItemInfo.ts), derived from the form's item meta by the form controllers' path/mode rules; the meta now records `mode` where it is built. `pathInSite` is normalized for plugins (`toPathInSite`): a create form's meta holds the full `/site/website/...` create path, an edit form's the in-site folder, and plugins get `/articles/2020/6/` in both. Installed like `useFieldValue` (lazyHostMembers / hostMembersImpl).
- **2026-12-16** — Documented descriptor `metadata/nativeUndo` in §5.4. A control with its own Ctrl+Z sets `<nativeUndo>true</nativeUndo>` (a boolean through fast-xml-parser, kept by `...descriptor.metadata`). Without it the field menu offers Undo last change, one step per burst of writes.
- **2026-12-14** — [#9656](https://github.com/craftersoftware/craftercms/issues/9656): control `<plugin>` entries without a `pluginId` (type, name and filename only, as in FE1 and the backend) are preloaded by Forms Engine and offered by Type Builder's palette. Preload identifies a plugin by its file URL (`_` as the id segment), the same identity render uses, so `collectControlPluginLocators` and `collectAffectedPluginControlFields` take `siteId`. Rendering FE1 controls is not supported: a control whose module rejects on import or has no `PluginDescriptor` export shows the in-place field error saying it was built for the previous forms engine and must be migrated, and the rest of the form renders. A file that can't be fetched keeps the generic load error (told apart by the browser's dynamic-import `TypeError` message, see `classifyControlPluginImportFailure`). The save block for controls that failed to load is unchanged. There is no migration guide link in the message yet; the docs are tracked on the ticket.
- **2026-12-14** — [#9656](https://github.com/craftersoftware/craftercms/issues/9656) (review L1 on #9672): `buildFileUrl` throws `InvalidPluginFileError` when `site`, `id`, `type` or `name` is exactly `.` or `..`, or the file path has a `.` / `..` segment. `encodeURIComponent` leaves those unchanged and the browser collapses them (and `%2e` forms) before the request, so the URL could leave `/file/{id}/` without the server-side containment seeing it. Every dot-segment in the file is refused, not only ones that climb above `{type}/{name}`: the 4.x route already refused them (`@ValidateSecurePathParam`) and relative references between plugin files are resolved by the browser, not by `buildFileUrl`. `importFile` / `importPlugin` reject with it; the control loader and `Widget` key such a locator by its raw values and show their usual load error; `registerPlugin` logs and skips such a `scripts` / `stylesheets` entry; `plugin.ftl` refuses the same values from its query string.
- **2026-12-10** — [#9277](https://github.com/craftersoftware/craftercms/issues/9277): `form-control` and `form-datasource` plugin installs now wire into the `ui.xml` Type Builder catalog (`ContentTypeManagement` `configuration/controls` / `configuration/dataSources`) instead of `site-config-tools.xml`, and fail the install when the catalog parent is missing. Type Builder resolves descriptors code-first through `resolveCatalogDescriptor` (own keys of the built-in table only), so a plugin or site config entry cannot override a built-in control or data source. See [type-builder-forms-engine-plugins.md §2.1](type-builder-forms-engine-plugins.md#21-project-plugin-package).
- **2026-11-27** — #9340: one ref-counted `watchInvalidFieldIds` watcher per form atoms object, shared by the local and parent readers; the first invalid-ids read is capped at `invalidFieldReadDebounceMs` so a hung validator can't leave the alert empty. Minimum save requirements come from `minimumSaveStateAtom` (`{ missing, known }`, previous object when unchanged), so an internal-name keystroke doesn't re-render `FormOrchestrator`; a rejected file-name validation is logged once per failed run.
- **2026-11-26** — Startup imports (craftersoftware/craftercms-e#1467). `craftercms.formsEngine.controls.useFieldValue` / `FormsEngineField` are lazy stand-ins (`lib/lazyHostMembers.ts`) backed by `lib/hostMembersImpl.ts`, so the FE2 form code and the Type Builder descriptors are no longer part of the startup bundle. Same API; see §5.5.
- **2026-11-17** — [#9344](https://github.com/craftersoftware/craftercms/issues/9344): corrected stale “Allowed Destinations unavailable until config.xml removed” comments/docs. Post-5.0.0.2 model documented in §3; linked [#9288](https://github.com/craftersoftware/craftercms/issues/9288)/[#9289](https://github.com/craftersoftware/craftercms/issues/9289)/[#9310](https://github.com/craftersoftware/craftercms/pull/9310).
- **2026-11-10** — FE2 save writes `<file-name>` again, derived from the final save path basename (`index.xml` / `foo.xml`), matching FE1/XB, and `<folder-name>` as the page folder slug (empty for home and non-pages). For non-embeds the form atom stays the path slug and only the XML serialize copy gets those path-derived names. Embeds keep their stored `<file-name>` and get `{objectId}.xml` only when they have none, set on the `values` object parents merge (NodeSelector does not use the XML copy). Path still wins for UI/validation and `originalValues`.
- **2026-11-10** — Invalid-field ids and minimum save requirements are derived state (#9340), not `fieldUpdates$` subscribers. `atoms.invalidFieldIds` is updated per field when that field's validation settles (`watchInvalidFieldIds`); `useInvalidFieldIds` / `useMinimumSaveRequirements` read atoms (with the same display debounce). The remaining `fieldUpdates$` subscribers — pending flag, version comment, item-mode write-through — are side effects only. See "FE2 subscription rules" in §2.
- **2026-11-09** — Removed the legacy Project Tools admin console: `cstudio-admin/base.js` and `mods/`, `/legacy-site-config`, `LegacySiteToolsFrame`, the `ui/legacy` workspace, blueprint/sample `site-config-tools.xml` (and its `config-list` entries). Appendix A / `4a6b57d9` permalinks for TB1/FE1 history are unchanged.
- **2026-11-06** — Documented site-config field-name postfix enforcement in §5.4 next to descriptor `suffixes`: exact ignore match, `endsWith` (not TB1 anywhere-in-name), top-level-only; helper is `ContentTypeManagement/fieldNamePostfix.ts` (#9352).
- **2026-11-05** — `FieldUpdate` stays `{ fieldId }` (no captured `value`). The `fieldChanges` and `onFieldChange` docs now say precisely when `value` is read: synchronously as each subscriber is notified, not once per write. If an earlier subscriber writes the same field during delivery, the nested change is delivered first and later subscribers get the newer value for the outer event too; filter by field or compare values when that matters. Pinned by a test in `fieldChanges.test.ts`. The TSDoc of the functions this PR adds or touches was completed.
- **2026-11-05** — Review fixes for the `fieldChanges` TSDoc and docs (#9369). A bare `distinctUntilChanged()` on changes never dedupes (each `FormFieldChange` is a new object), so the loop guidance now says to filter by field or compare values. Operators that hold an inner observable (`switchMap`, `concatMap`, `mergeMap`) complete only when the inner settles, so the `switchMap` example now keeps its `Subscription` and unsubscribes it from the `initialize` cleanup; `debounceTime` flushes its pending value on completion. Only the change wrapper is frozen (shallow): `value` is the live value by reference, read when each subscriber is notified. `FormControllerRelevanceContext` declares `fieldChanges` (always `EMPTY`). The controller state's `fieldChangeUnsubscribers` set is now `fieldChangeTeardowns`. The types are not re-exported from the package entry point, so the docs no longer promise editor IntelliSense.
- **2026-11-05** — Form controllers get a read-only `fieldChanges` observable of `{ fieldId, value }` next to `onFieldChange` (#9369). It is built through the same host bridge, so controllers never receive the subject and cannot push events. Disposing the controller context completes every subscriber, and the relevance context's `fieldChanges` completes immediately. `onFieldChange` behaves as before, and `FORM_CONTROLLER_API_VERSION` stays `1`. Internally `fieldUpdates$` now carries `FieldUpdate { fieldId }` objects instead of bare strings (declared once in `formsEngineContext.ts`, no `value` or `previousValue`). `onFieldChange`, `fieldChanges` and `FormFieldChange` carry full TSDoc in `formControllers/types.ts` (when to use which, lifecycle, examples), which `build:tsc` copies into the emitted `.d.ts` files.
- **2026-11-05** — Changed-field tracking is state in one atom, not a mutable `Set` plus a side-channel version atom (#9338). `changedFieldIds` is `PrimitiveAtom<ReadonlySet<string>>`, a write that leaves membership alone keeps the same set (so most keystrokes recompute nothing), clears (save checkpoint, stack rebuild, Type Builder commit) set a new set and do not emit on `fieldUpdates$`. `lib/changedFieldAtoms.ts` is gone. `onFieldChange` and `FORM_CONTROLLER_API_VERSION` are unchanged. See the _Changed fields_ note in §2.
- **2026-11-05** — Open repeat item forms find their item again before every write (#9338). The launch index goes stale when a save, reorder or delete lands after the form opened, so the item form save, the selected-fields write-through and the close restore resolve the index from the launch item and the repeat field's shared row keys (`currentRepeatItemIndex`), and skip the write when the item is gone. The pencil does the same at click time, and Add/remove re-check minCount/maxCount against the stored array. A controller `setValue('rows_o.1.name_s', …)` now carries the row key to the copied item, so the row does not remount. `carry` mints a key for an item that never had one. `clearStackPendingFlags` empties to `EMPTY_CHANGED_FIELD_IDS`, and the touch sort list keys rows by `item.key`. A parent save also finds each selected item in the saved array by row key (`repeatItemInValues`), and an item that is gone keeps its pending flag and checkpoint (`itemGone`).
- **2026-11-04** — FE2 form item reads are granular (#9336, #9353). `ItemContext`/`useItemContext` are gone: `FormItemKeyContext` carries the item's store key, `useFormItem*` hooks subscribe at the leaf that renders item data, and `getItem()` (store-backed, required on `StableFormContextProps`) serves callbacks. The `FormBootstrap` wrapper subscribes to item existence only (`useFormItemGate`), the workflow refetch reads the path when an event arrives (`useAffectedPackagesRefetch`), `NodeSelector` subscribes to the paths it shows (`useItemsByPaths`), and `getItem`/`dataSourceServices` are published on the stable entry from a layout effect (`useFormEntryProvisioning`). The Type Builder's virtual form has no item and uses the per-field data-source services fallback. Rules and rationale: "FE2 subscription rules" in §2.
- **2026-11-04** — Editing the FE2 file name re-validates only the file-name field (#9327). `fileName` left the validator context and `ValidatorMetaData`. `fileNameValidator` validates the field's own value, and a validator that needs the name reads `getValue('file-name')`. On edit the `file-name` value starts from the item path, not the XML element, and the path wins when they disagree. `originalValues['file-name']` is seeded the same way, so rollback of an untouched page is not a rename. Embedded components skip `file-name` when validated, since they have none. In a repeat item, inline or opened, a `file-name` control is an ordinary field: it gets no item file-name rules, and only the constraints its content type declares apply. `useLoadableAtom` keeps the previous result while a field validates again.
- **2026-11-04** — Restored the FE1/TB1 explanation removed with #9197 as Appendix A (catalog and plugin discovery, FE runtime, plugin transport, form controllers), with file/line permalinks pinned to `4a6b57d9`, plus an FE1 → FE2 parity map (A.5). §5.2, §5.3, §5.6, §5.8, §5.9 and the plugins companion now point to it. Fixed the stale `samples/site-config-tools.xml` path in the appendix (the real sample is `sample-site-config-tools.xml`) and corrected the plugin-control load description (plugin controls use dynamic `import()`, not `requireModule`).
- **2026-11-03** — FE2 plugin hooks are isolated and the host state is read-only (#9306). A plugin `valueRetriever` that throws falls back to the raw value for its own field. A plugin `valueSerializer` that throws stops the save with an error naming the field and plugin. Hooks get frozen field definitions. The controls, data sources and form controller hosts are frozen, and registry reads return read-only entries. `registerPlugin` also refuses types owned by Type Builder controls, validates `fieldSx`, and keeps bindings registered with `registerDataSourceBindings`. The save gate uses the latest validation run. The plugin contract types are exported from `models`.
- **2026-11-03** — Plugin validator messages are normalized before they reach the field (#9306). A descriptor with a missing or empty `id` and a `defaultMessage` gets an `id` derived from it, so it formats instead of crashing the field. A malformed message makes the result a failed validator. A validator that throws, rejects, or returns a malformed result now shows the user a generic "couldn't be validated" message, with the detail in the console only.
- **2026-11-02** — FE2 C-3 / `9293`: remap legacy system-field types once in `parseLegacyFormDefinitionFields` via `legacyTypeRemap` (`disabled` → `checkbox`, `internal-name` → `input`). FE2 map aliases for those ids are not needed; TB insert remapping via `systemFieldsTypesMap` unchanged. Updated §5 system-field note and §8 remapping / non-rendering entries.
- **2026-10-30** — FE2 plugin API settled (#9306). Hooks are value-first with one context object: retriever `(value, { field })`, serializer `(value, { field, contentTypesById })`, validator `(value, { field, signal, siteId, getValue }) => { valid, messages }` (async allowed, malformed result is invalid). The XML builder's special keys are exported constants and published at `craftercms.formsEngine.controls.xmlKeys`. `ControlProps<V>` is generic with read-only `field` / `contentType` and host-generated `inputId` / `labelId`. Plugin controls render inside `FormsEngineField` by default (`fieldChrome: false` opts out, `fieldSx` styles the wrapper); the load-error placeholder is not double-wrapped. `formControllers` `load` / `getCached` / `clearCache` moved under `__internal`. API versions stay at 1.
- **2026-10-30** — Controls, data sources, and form controllers share one version rule: a missing `apiVersion` counts as `1`, and any other value is rejected at load. A data-source rejection names the plugin id and type and installs nothing from that plugin. `FORM_CONTROLLER_API_VERSION` is published as `craftercms.formsEngine.formControllers.apiVersion`. See plugins companion [§10](type-builder-forms-engine-plugins.md#10-plugin-api-versioning).
- **2026-10-30** — Plugin API versions are one integer per contract (controls, data sources, form controllers), not semver. Bump only for a breaking change. Policy and the current missing-value rules: plugins companion [§10](type-builder-forms-engine-plugins.md#10-plugin-api-versioning).
- **2026-10-30** — FE2 control contributions take an optional `apiVersion` (`CONTROL_API_VERSION`, currently `1`). A missing value counts as `1`. `registerPlugin` refuses any other value with an error that names the plugin id and the control type, and installs nothing from that call (same as any other invalid control entry). See plugins companion §6 and §9.3. #9303
- **2026-10-22** — `EditTypeView`'s `parseConfigPlugins` now normalizes descriptor `metadata.additionalFields` with `asArray` (see §5.4), matching the Redux `uiConfig` reducer for that field; `metadata.suffixes` is still not normalized on this path. This supersedes the `parseConfigPlugins` note in the `additionalFields` entry below.
- **2026-10-22** — Expose `useFieldValue` on `craftercms.formsEngine.controls` (`formsEngineControlsHost` in `dataSources/host.ts`; implementation in `lib/formsEngineContext.ts`). Plugin controls use this host hook — `const [value, setValue, exists] = useFieldValue(field.id + '_tz')` — to access sibling fields, e.g. descriptor-declared additional fields such as `{id}_tz` / `{id}_bk`, without depending on the atoms map or Jotai. An uninitialized field returns `[undefined, setValue, false]` (the setter is a no-op) instead of throwing. This supersedes exposing `StableFormContext` + Jotai `useAtom` on the same host (added earlier on this branch): neither is a host member anymore. See §5.5.
- **2026-10-22** — Expected `ui.xml` shape for descriptor `metadata/additionalFields` documented in §5.4: repeated leaf elements under `widget[id="craftercms.components.ContentTypeManagement"] > configuration > controls > control > descriptor > metadata` (one `<additionalFields>{id}_tz</additionalFields>` per template; same for `<suffixes>`), _not_ the `<additionalFields><id>…</id></additionalFields>` shape persisted per field in `form-definition.xml`. A single element deserializes as a bare `string`, multiples as `string[]`; the Redux `uiConfig` reducer now reads the nested `control > descriptor` (previously it looked for a top-level `descriptor`, so XML descriptors were not registered there) and normalizes `suffixes`/`additionalFields` via `asArray` (`string[] | null`), while `variableValidator` now `asArray`s `meta.additionalFields` itself because `EditTypeView`'s `parseConfigPlugins` path does not normalize `metadata`. `{id}` expands to the field id via `processAdditionalFieldMacro`; entries without it are verbatim.
- **2026-10-06** — An embedded commit keeps that form session's deny-list on the values object (WeakMap, not XML). Parent validation uses it, so a field hidden at bootstrap or only in `create` mode is not re-judged after commit. Opening the component again starts a new session. A reloaded controller does not reuse the stored list.
- **2026-10-06** — A failed `initialize` disposes its context before the stack entry drops it, so a continuation cannot `setValue`, `onFieldChange` or `notify`. A disposed context ignores `notify` as well as writes and new listeners.
- **2026-10-06** — Form-definition writes for a site + type are queued (`queueFormDefinitionWrite`). `setJsControllerEnabled`, `associateTemplate`, `dissociateTemplate` and the Type Builder save each read or build their document at their turn; the Type Builder save applies the latest persisted `<controller>` flag then. Two writers can no longer each read the old definition and drop the other's change.
- **2026-10-06** — One relevance contract: `isFieldRelevant` runs before `initialize` on a read-only `FormControllerRelevanceContext` (values as loaded, plus `siteId`, `contentType`, `path`, `mode`, `isEmbedded`), built by one factory for open forms and for parent validation of unopened embedded components. An open embedded component reuses the parent's cached verdict for its value object. Writes, listeners and notifications during relevance are ignored with a warning. Path helpers moved to `formControllers/fieldPaths.ts`.
- **2026-10-06** — Embedded relevance verdicts are cached per controller object, then per component. A reloaded controller re-judges unchanged components instead of reusing the previous code's deny-list. The embedded resolver reuses the owning form's relevance-target collector.
- **2026-10-06** — A disposed controller context refuses `onFieldChange` (no-op unsubscribe, no subscription) and `setValue`. A pending `initialize` that resumes after a replacement attach can no longer subscribe to the shared `fieldUpdates$` or write the form's atoms.
- **2026-10-05** — A `<controller>` write that lands after the type properties form closed now updates the Type Builder working copy, so saving the type no longer reverts it. Rollback keeps the persisted flag.
- **2026-10-05** — Type Builder controller actions are serialized. A JavaScript delete that disables the flag and then fails to remove the file stays visible as "disabled, file still exists," with Delete still available to retry.
- **2026-10-05** — `onFieldChange` and dirty-tracking run when a field value is written, not when its validation atom is read. A hidden field now notifies listeners, and editing `file-name` no longer emits a change for every other field. The validation-read side effect is gone.
- **2026-10-05** — `internal-name` joins `file-name` as a field `isFieldRelevant` cannot hide. The save path requires both, so hiding an empty `internal-name` used to block save with an alert for a field the author could not see.
- **2026-10-05** — Relevance deny-list is qualified paths. Repeat subfields are resolved once by the owning form; embedded components are resolved against their own controller through a read-only context, memoised per value identity. Recursive validators skip rejected children and still enforce count and size constraints.
- **2026-10-05** — Controller state is committed before `initialize`, so `onFieldChange` listeners can be torn down while the hook is still pending. A cleanup that arrives after disposal runs once and does not replace newer state. The host still cannot cancel other async work the controller started.
- **2026-10-05** — A failed form-controller load evicts only its own cache entry. A concurrent reload that already replaced that entry is left in place.
- **2026-10-05** — `onBeforeSave` may rewrite `file-name`. The save path reads the filename atom after the hook (rename detection and path construction), and `setValue('file-name', …)` keeps the dedicated filename atom and the `file-name` value atom in lockstep so `onSave` sees the same name.
- **2026-10-05** — `setJsControllerEnabled` returns `false` only for a missing form-definition. Failures from `writeConfiguration` on an existing definition propagate, so JavaScript delete does not treat them as the unsaved-type case or remove `form-controller.js`. Earlier the same day: the draft flag commits only after that write succeeds; saving or deleting `form-controller.js` writes `<controller>` on the saved definition. Loader contract: Blob import requires one standalone file; relative imports are unsupported. Repeat ancestor lookup stops at the nearest non-repeat form and does not borrow a further ancestor's controller when that form has none.
- **2026-10-02** — FE2 form controllers implemented under `FormsEngine/formControllers/`. Contract: `onFieldChange` (not an Observable), `notify`, `onBeforeSave` may return `{ ok, message }`, `mode` + `isEmbedded` as two axes. Repeat stacked forms reuse the parent controller for `isFieldRelevant` only (no `initialize` / `onBeforeSave`). Relevance is a deny-list (`irrelevantFieldIds`) so extra validation atoms stay in the save snapshot. TB Form/Groovy controller fields are the single edit/delete UI; header shortcuts removed. Worked example inlined in §5.9.
- **2026-09-08** — Repeat stacked-form bootstrap now awaits `preloadControlPluginsForFields` for `fieldsToRender` (+ item values for nested embeds) before `createParsedValuesObject`/`setFieldAtoms`, and passes failures into `initializeState` (parity with create/edit/embedded). Same day earlier: `useSaveForm` awaits preload before `buildContentXml`; bootstrap preload failures map to `affectedPluginControlFields` and block save.
- **2026-08-12** — `collectControlPluginLocators` / `preloadControlPluginsForFields` now walk node-selector `item.component` values (resolve embedded content types + nested fields, including repeats) so embedded plugin controls register before `createParsedValueForField`. Call sites pass content object + `contentTypesById`.
- **2026-08-11** — Embedded stacked-form bootstrap now awaits `preloadControlPluginsForFields` for the embedded content type before `prepareEmbeddedItemForm`/`setFieldAtoms` (parity with create/edit preload so plugin validators/retrievers exist).
- **2026-08-07** — Expose `FormsEngineField` on `craftercms.formsEngine.controls`. Plugin controls render bare (built-ins wrap themselves), so a failing plugin validator previously showed only in the ToC; wrapping in the host field chrome restores parity (label, invalid styling, validity messages).
- **2026-08-07** — Plugin control validators: optional `ControlPluginContribution.validator` installed by `registerPlugin`; `getFieldValidator` / `hasFieldValidator` fall back after built-in `validatorsMap`; host `getValidator`; sample rejects angle brackets. Same preload path as IO hooks.
- **2026-08-07** — Plugin control IO hooks: `ControlPluginContribution.valueRetriever` / `valueSerializer` installed by `registerPlugin`, looked up after built-in maps in `valueRetrievers` / `valueSerializers`. Form bootstrap preloads via `preloadControlPluginsForFields` before parse; save-time preload added later (see 2026-09-08). Host: `craftercms.formsEngine.controls.getValueRetriever` / `getValueSerializer`. Sample updated.
- **2026-08-06** — Controls cleanup (`7418`): retired unused `link-input` / `link-textarea` / `linked-dropdown` from FE2 maps + TB descriptors. Closed the former “non-rendering control-map entries” open item: those three are removed; `disabled` / `internal-name` remain TB catalog ids that remap on insert via `systemFieldsTypesMap` to `checkbox` / `input` (locked field ids). Documented under completed design decisions.
- **2026-08-05** — Implemented WebDAV uploads (`img-WebDAV-upload`, `video-WebDAV-upload`, `WebDAV-upload`) on `uploadExternalAssets` (`profileType: 'webdav'`). Removed emptied `remoteStubs.ts`; only `video-S3-transcoding` remains as a hard-fail stub.
- **2026-08-05** — Implemented `S3-upload` FE2 upload (`item` selection, no file-type filter) on the shared `uploadExternalAssets` path.
- **2026-08-05** — Implemented `img-S3-upload` FE2 upload (`IMAGE_MIME_TYPES`, `profileType: 'aws'`) on the shared `uploadExternalAssets` path.
- **2026-08-05** — Implemented `video-S3-upload`: registered `ExternalAssetUploadDialog`, added `uploadExternalAssets` / `createExternalUploadAction`, and mapped S3 response `item.url` into asset selections. Remaining remote upload stubs still open.
- **2026-08-05** — Implemented `WebDAV-repo` (item) and `video-WebDAV-repo` (asset, `type: 'video'`) FE2 browse (`profileType: 'webdav'`, `repoPath` + `profileId`). All remote browse stubs are now real; only upload/transcoding stubs remain.
- **2026-08-05** — Implemented `video-S3-repo` (asset, `type: 'video'`) and `S3-repo` (item, no type filter) FE2 browse on the shared `browseExternalAssets` path.
- **2026-08-04** — Implemented `img-WebDAV-repo` FE2 browse on the same `browseExternalAssets` / `BrowseExternalAssetDialog` path as S3 (`profileType: 'webdav'`, `repoPath` + `profileId`, `type: 'image'`).
- **2026-08-04** — Implemented `img-S3-repo` FE2 browse: registered `BrowseExternalAssetDialog` in `studioUI`, added `showBrowseExternalAssetDialog` + `DataSourceServices.browseExternalAssets` + `createExternalBrowseAction`, and replaced the stub module with a real browse action (`profileType: 'aws'`, `type: 'image'`). Remaining S3/WebDAV stubs still open.
- **2026-08-24** — Stacked drawer remounts `FormBootstrap` for the parent slot when a child closes (`key` includes `stackFormCount`). Prep now restores existing `formsStackData[stackIndex].atoms` / `itemMeta` on first mount of that instance so NodeSelector (and other in-memory parent edits) survive creating an embedded from a stacked form. Reload / later effect runs still re-prep. Recorded under §8 completed design decisions — no open decision remains for this behavior.
- **2026-08-03** — Convergence-gap audit reflected in §8: remaining work includes S3/WebDAV stubs, null control-map entries (`disabled` / `internal-name` / `link-input` / `link-textarea`), FE2 RTE plugin parity, and focused compatibility tests. Control-plugin `PluginDescriptor.id` ownership checks and atomic `registerPlugin` preflight were already implemented — recorded under completed design decisions, not left as open gaps.
- **2026-08-03** — Refined §5.9: all `FormController` hooks may be async (host awaits); clarified on-disk path, form_controller API, and FE2 loader call site (`formControllerLoader` from form bootstrap — not `importPlugin`).
- **2026-08-03** — Decided FE2 form-controller design (§5.9): keep type-local `form-controller.js` gated by `hasJsController`; load via authenticated form_controller API + ESM Blob import; export `FormController` hooks (`initialize`, `isFieldRelevant`, `onBeforeSave`) — **not** a `PluginDescriptor`. FE1 YUI controllers are incompatible (migrate by rewrite). TB must fix Client-side Controller to edit `form-controller.js` instead of Groovy. Implementation still TODO.
- **2026-07-31** — Implemented FE control plugins on the single `PluginDescriptor` model: `controls` + `ControlPluginContribution`, `registerPluginControls`, control contribution registry, `controlPluginLoader` rewritten to `importPlugin` + `field.type` lookup (removed raw `import(url)` / bare default component). Sample: `samples/fe2-control-plugin.example.mjs`.
- **2026-07-31** — Documented FE control plugin convergence spec (`fe2-control-plugin-single-model-implementation.md`): `PluginDescriptor.controls`, registry + `registerPluginControls`, rewrite `controlPluginLoader` to mirror DS `loadDataSourceModule`. Updated plugins companion §9.6/§9.8 and open decisions.
- **2026-07-30** — Implemented single plugin model for FE data sources: `PluginDescriptor.dataSources`, `registerPlugin` installs into the DS registry, `loadDataSourceModule` only calls `importPlugin` + type lookup (removed bare-module packaging). Also fixed NodeSelector Create for shared-content with empty Default Type (`allowedCreatePaths`), and content-types reactivity for wildcard create actions.
- **2026-07-27** — Documented the project-plugin package/install layer, modern `PluginDescriptor`/widget runtime, official FE1 control/DS contracts, and local `authoring-ui-plugin-examples` build flow in the plugin companion doc. Confirmed current FE2 controls use a separate direct-import convention, FE2 has no DS plugin runtime, legacy package auto-wiring targets `site-config-tools.xml`, and the example repo's `forms-engine` bundle is not connected to current FE. Follow-up from deeper review: non-React/`craftercms.define` registration paths, `build/` vs `dist/` outputs, Plugin Host app examples, and `fe-control-plugin.js` as an FE1 reference.
- **2026-07-24** — Documented legacy/new control, DS, plugin, and form-controller architecture. Confirmed legacy TB catalog comes from `administration/site-config-tools.xml`; new TB reads `ui.xml`. New FE dynamically loads control plugins but interprets inert DS records through hard-coded consumer switches; DS plugin round-trip and form controllers are not implemented. Follow-up notes: descriptor lookup precedence is inconsistent by operation; `EditTypeView` bypasses Redux `uiConfig`; several FE control-map entries remain null.
- **2026-07-24** — Created this context doc + Cursor rule for multi-agent handoff. Next TB is ContentTypeManagement, centered on `components/EditTypeView.tsx`. Primary near-term theme: unify type definition into form-definition.xml (blocked on backend config.xml usage).
