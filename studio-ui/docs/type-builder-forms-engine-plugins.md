# Type Builder & Forms Engine — Plugin Architecture

> Companion to [`type-builder-forms-engine.md`](type-builder-forms-engine.md). Read this before designing or changing dynamic controls, data sources, FE form controllers, plugin loading, or TB plugin discovery.

Last updated: 2026-12-22

## 1. Why plugins are part of the core design

CrafterCMS developers can extend Studio through project plugins. For TB/FE, plugins are not an edge case:

- TB must discover plugin controls and data sources, show them in its catalog, and expose configuration forms for them.
- TB must persist enough identity/configuration in `form-definition.xml` for FE to use the selected extension later.
- FE must load and execute the plugin implementation, connect it to form state, validate/serialize its values, and isolate failures.
- Installing/uninstalling a plugin must wire/unwire the appropriate project configuration without corrupting existing types.

Official documentation:

- [Plugins](https://craftercms.com/docs/current/by-role/developer/composable/extensions/plugins.html)
- [Crafter Studio Plugin Examples](https://craftercms.com/docs/current/by-role/developer/composable/extensions/resources/plugin-ui-example.html)

Local examples:

`/Users/rart/Workspace/authoring-ui-plugin-examples`

## 2. Separate the three plugin mechanisms

### 2.1 Project plugin package

A project plugin is an installable file bundle described by `craftercms-plugin.yaml` (`descriptorVersion: 2`). The descriptor contains marketplace metadata, compatible CrafterCMS versions/editions, and optional `installation` entries.

Installation copies authoring assets into the site repository. Relevant mapping:

```text
plugin source:
  authoring/static-assets/...

installed site:
  /config/studio/static-assets/plugins/<plugin-id-path>/...
```

Plugins can also deliver content types and therefore type-local files such as `form-definition.xml`, `controller.groovy`, thumbnails, and potentially `form-controller.js`. Do not ship a type-local `config.xml`: since 5.0.0.2 nothing reads it, so anything put there is silently ignored. Former `config.xml` settings (`paths`, `previewable`, `delete-dependencies`, `copy-dependencies`, `allowed-roles`, …) go in `form-definition.xml` (see [type-builder-forms-engine.md §3](type-builder-forms-engine.md#form-definitionxml)).

The `installation` block performs declarative XML auto-wiring. Important fields:

- `type`: e.g. `preview-app`, `form-control`, `form-datasource`
- `parentXpath`: insertion parent where required
- `elementXpath`: identity/removal test for install/uninstall
- `element`: XML subtree to add

Historically:

- `form-control` adds a `<control>` to `administration/site-config-tools.xml`
- `form-datasource` adds a `<datasource>` there
- modern UI widgets add `<widget>` declarations to `ui.xml`

The legacy admin console that read `site-config-tools.xml` (`cstudio-admin/base.js`) has been removed; blueprints no longer ship that file. Since [#9277](https://github.com/craftersoftware/craftercms/issues/9277), `form-control` / `form-datasource` installs wire into the `ui.xml` Type Builder catalog (see below). Installation accepts a `form-control` / `form-datasource` entry only when it is a `<control>` / `<dataSource>` with a non-blank `id` and a `<descriptor>`, and it checks that before writing anything to the site. Entries that earlier installs wrote to `site-config-tools.xml` are not moved, so the new TB doesn't show them until they are migrated.

#### Current wiring targets

- `form-control` appends its element under `//widget[@id='craftercms.components.ContentTypeManagement']/configuration/controls` in `ui.xml` (`control.xslt`)
- `form-datasource` appends its element under `.../configuration/dataSources` in `ui.xml` (`datasource.xslt`)
- `preview-app` adds `<widget>` declarations to `ui.xml` at the installation `parentXpath` (`ui.xslt`)

`form-control` and `form-datasource` packages omit `parentXpath` (the model default is the string `"null"`). Their transforms therefore choose the catalog parent themselves. The inserted subtree is still the package `element`. Before writing anything to the site, `installPlugin` and `copyPlugin` check that each `form-control` / `form-datasource` entry is a `<control>` / `<dataSource>` with a non-blank `id` (attribute or child) and a `<descriptor>`. An entry in the legacy FE1 format fails the installation and leaves the site unchanged. Type Builder lists a control or data source from a catalog entry when it has an `id` and a `<descriptor>`, and it reads data-source entries as `dataSource`.

Type Builder looks up that descriptor code-first, for controls and for data sources. `resolveCatalogDescriptor` (`components/ContentTypeManagement/catalogDescriptorLookup.ts`) returns the built-in descriptor when the type id is one Studio ships, and the `ui.xml` descriptor otherwise. A plugin or site config entry cannot override a built-in type. Insert, the properties form, field commit, field-name suffixes, and data-source property serialization all use that lookup (`resolveControlDescriptor` / `resolveDataSourceDescriptor`). Forms Engine control hooks follow the same rule (`resolveControlDescriptors`).

### 2.2 General modern Studio UI plugin

A modern UI bundle default-exports (or exports as `plugin`) a `PluginDescriptor`:

```ts
interface PluginDescriptor {
	id: string;
	locales?: Record<string, object>;
	widgets?: Record<string, React.ComponentType | NonReactWidgetRecord>;
	scripts?: Array<string | object>;
	stylesheets?: Array<string | object>;
	/** Author-contributed helpers (underscore-style). Typed today; host publish/eager-load still open. */
	utils?: Record<string, unknown>;
	/** FE2 DS modules — keyed by DS type id; installed by registerPlugin. */
	dataSources?: Record<string, DataSourceModule>;
	/** FE2 controls — keyed by control type id (= field.type); installed by registerPlugin. */
	controls?: Record<string, ControlPluginContribution<AnyValue>>;
}
```

`widgets` may be omitted when the bundle is a library or FE contribution package (see §9). Demand-loading a DS or control plugin does not require rendering a widget from that bundle. Eager load for lib-only plugins (no form field referencing them) is still an open follow-up.

`ui.xml` typically references a bundle through a widget's plugin locator:

```xml
<widget id="org.example.someWidget">
  <plugin
    id="org.example"
    type="examples"
    name="library"
    file="index.js"
  />
</widget>
```

The `Widget` host:

1. checks the global component registry for the widget id;
2. if absent, calls `importPlugin(pluginLocator)`;
3. dynamically imports the bundle from the site plugin-file API;
4. registers the descriptor's widgets, locales, scripts, and stylesheets;
5. renders the newly registered widget.

`ui/app/src/services/plugin.ts` provides:

- `buildFileUrl` / `createFileBuilder` — plugin asset locator
- `importFile` — import a raw ESM file without registering a descriptor
- `importPlugin` — import a `PluginDescriptor` bundle and register it
- `registerPlugin` — add descriptor to the global plugin registry
- `registerComponents` — add widgets to the global component registry

Registration details:

- descriptors that share an id merge into one record: each file adds its widgets, controls, data sources, locales, scripts and stylesheets (each asset once), and two plugin installs that share an id get one console warning;
- widgets are deduplicated independently by widget id;
- relative `scripts` / `stylesheets` resolve beside the imported bundle;
- locales augment Studio translations;
- imported bundles are cached by the widget host's generated file URL.

Alternate registration paths also exist:

- **Non-React widgets** may export `{ main({ craftercms, element, configuration }) }` instead of a React component; `NonReactWidget` mounts them into a host element.
- **UMD/AMD-style plugins** can register through `craftercms.define(...)`, which ultimately calls the same `registerPlugin` path. Relative scripts/stylesheets are harder to resolve when the original file locator is not tracked.

### 2.3 FE control/DS plugin

Legacy FE plugins (FE1, removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197); see [Appendix A](type-builder-forms-engine.md#appendix-a--legacy-fe1tb1-reference-historical-removed-in-9197) of the main doc) do **not** use the modern `PluginDescriptor`/widget registry. Their `<plugin>` record is an asset locator embedded in the TB catalog and later copied into `form-definition.xml`:

```xml
<plugin>
  <pluginId>org.example.plugin</pluginId>
  <type>control|datasource</type>
  <name>extension-name</name>
  <filename>main.js</filename>
</plugin>
```

That locator identifies one implementation file through `/studio/1/plugin/{siteId}/file/{pluginId|_}/{type}/{name}/{file path}` (`buildFileUrl`; `_` for plugins without an id). A locator whose `siteId`, `pluginId`, `type` or `name` is `.` or `..`, or whose file path has such a segment, is refused (`InvalidPluginFileError`): the browser would resolve those as path navigation before sending the request. Loaders treat it as a failed load (generic load error, save blocked).

**FE2** loads the same locator through `importPlugin` and expects a `PluginDescriptor`. Control contributions live on `descriptor.controls` (keyed by `field.type`); DS contributions on `descriptor.dataSources` (keyed by `record.type`). The host registers everything — plugins do not self-register.

`pluginId` is optional in the locator (`type`, `name` and `filename` are enough, as in FE1 and the backend). FE2 does not render FE1 controls: a control module that rejects on import, or has no `PluginDescriptor` export, shows an in-place error in its field saying it was built for the previous forms engine and must be migrated. The rest of the form renders and saving stays blocked while the control is unavailable.

## 3. Plugin identities are not one thing

Keep these identities explicit; examples do not always use the same value:

| Identity                                           | Purpose                                              |
| -------------------------------------------------- | ---------------------------------------------------- |
| `craftercms-plugin.yaml` `plugin.id`               | installable package / marketplace identity           |
| plugin file locator (`id`, `type`, `name`, `file`) | physical asset location in the installed project     |
| `PluginDescriptor.id`                              | runtime descriptor registration/deduplication        |
| widget id                                          | component lookup and UI placement                    |
| FE control/DS `name`                               | legacy module prefix and type identity               |
| content-type field/DS `type`                       | persisted runtime selection in `form-definition.xml` |

Do not infer one from another without an explicit mapping.

Naming differences also exist:

- `ui.xml` widget locator uses attribute `file`;
- legacy FE XML uses child `filename`;
- `PluginFileBuilder` uses property `file`;
- `plugin.ts` sends query parameter `filename`;
- current public docs illustrate the low-level URL with query parameter `file`.

Before consolidating loaders, confirm which query names the backend accepts and normalize at one boundary.

## 4. Local example repository

Repository:

`/Users/rart/Workspace/authoring-ui-plugin-examples`

Structure:

```text
craftercms-plugin.yaml        # package descriptor + auto-wiring
examples/                     # source workspaces
  component-library/          # representative modern PluginDescriptor bundle
  forms-engine/               # FE extension experiment/skeleton
  ...
authoring/                    # generated installable output
  static-assets/plugins/
    org/craftercms/examples/
      library/index.js
      forms-engine/index.js
```

The Yarn root declares `examples/*` as workspaces. Individual examples build with Rollup and copy `dist/index.js` into `authoring/...`, making `authoring` the payload installed into a Studio site.

Two build outputs matter for the Rollup packages:

- `build/` — TypeScript emit that still imports `@craftercms/studio-ui` packages; useful for local/npm consumption (for example the CRA workspace).
- `dist/` — Studio runtime bundle with host externals rewritten to `craftercms.*`; this is what gets copied under `authoring/`.

### 4.1 `component-library`: authoritative modern bundle pattern

Source: `examples/component-library/src/index.tsx`.

It default-exports a `PluginDescriptor` containing:

- several widget ids mapped to React components;
- `en` / `es` locales;
- optional additional scripts and stylesheets.

Its Rollup build:

- outputs an ES module;
- treats React, React DOM, React Intl, Redux, RxJS, MUI, and `@craftercms/studio-ui` as Studio-provided externals;
- rewrites package imports to host globals such as `craftercms.libs.*`, `craftercms.components`, and `craftercms.services.*`;
- copies the result to `authoring/static-assets/plugins/org/craftercms/examples/library/index.js`.

This host-externalization is important: plugins should share Studio's React/MUI/Redux instances instead of bundling duplicate runtimes.

The root `craftercms-plugin.yaml` auto-wires selected component-library widgets into `ui.xml`. The `Widget` host later imports the one library bundle; registering it makes every exported widget available, including widgets not directly referenced by the first declaration.

Only two widgets are auto-installed (`viewProjectsPanelButton`, `vanilla`). The remaining widgets in the same bundle require manual `ui.xml` wiring.

### 4.2 `forms-engine`: useful direction, not current FE wiring

`examples/forms-engine` builds a modern `PluginDescriptor` whose `widgets` contain `ExampleControl` and `ExampleDataSource`.

However:

- those components are placeholder React views, not complete FE contracts;
- the root package descriptor does not auto-wire this bundle;
- current FE resolves control/DS implementations from `PluginDescriptor.controls` / `.dataSources`, not from the global widget registry;
- putting FE controls only under `widgets` does not make them available to Forms Engine.

Treat this example as an experiment illustrating a registry-based direction; use section 6 (FE2 controls) and section 9.3 for the current FE2 contribution contract.

### 4.3 Other examples in the same repo

The monorepo also demonstrates **Plugin Host apps**, which are full pages/apps loaded via Studio's plugin host rather than FE control/DS contracts:

- `app-vanilla` — zero-build IIFE that consumes `window.craftercms`
- `cra` — Create React App that can import the component-library `build/` output during local development
- `app-external-sources` — Vite app (`awes`) that can serve assets externally or embed them under `authoring/`

Useful for Studio chrome/app plugins; not the primary contract for TB/FE field extensions.

## 5. Official FE plugin documentation describes FE1

The current public “Form Engine Control” and “Form Engine Data Source” examples still document the legacy YUI architecture.

### Control contract

- file location: `authoring/static-assets/plugins/{pluginId}/control/{name}/{file}.js`
- constructor receives `(id, form, owner, properties, constraints, readonly)`
- extends `CStudioForms.CStudioFormField`
- declares label/name/properties/constraints
- owns imperative DOM rendering and value/model updates
- registers with `CStudioAuthoring.Module.moduleLoaded(controlName, ControlClass)`

### Data-source contract

- file location: `authoring/static-assets/plugins/{pluginId}/datasource/{name}/{file}.js`
- constructor receives `(id, form, properties, constraints)`
- extends `CStudioForms.CStudioFormDatasource`
- declares `getInterface`, `getName`, `getSupportedProperties`
- exposes operational methods such as `getList(callback)`, `add`, browse, create, edit, etc.
- registers with `moduleLoaded(dataSourceName, DataSourceClass)`

The docs explicitly state the desired separation: controls manage capture/selection UI and delegate retrieval/actions to swappable data sources.

These FE1 implementations are not source-compatible with FE2 React controls. New FE already reports this incompatibility when a legacy control file is loaded as a React module.

## 6. Current FE2/TB2 plugin status

### FE2 controls: functional (single plugin model)

For a field with `field.properties.plugin`, `ControlWrapper` (`renderControl.tsx`):

1. creates a plugin locator from `type`, `name`, `filename`, `pluginId`;
2. loads via `controlPluginLoader` → `importPlugin` → `descriptor.controls[field.type]`;
3. renders the registered React component inside `FormsEngineField` (unless the contribution sets `fieldChrome: false`);
4. uses `dataSourceBindings` from the descriptor control entry (registered for `field.type`);
5. resolves `ControlProps.dataSources` before render;
6. isolates load/render errors.

Plugin control export:

```js
export default {
	id: 'org.example.my-controls',
	controls: {
		'my-custom-picker': {
			// Optional. Current contract is 1 (`CONTROL_API_VERSION`). Omit to mean 1.
			apiVersion: 1,
			Component: MyPicker,
			// Optional. Default true: the host wraps Component in FormsEngineField. false renders it bare.
			fieldChrome: true,
			// Optional. sx for the default wrapper. Ignored when fieldChrome is false.
			fieldSx: { mt: 1 },
			dataSourceBindings: [{ propertyName: 'itemManager', interfaces: ['item'], selection: 'multi' }],
			valueRetriever: (raw, ctx) => /* XML → form value; ctx = { field } */,
			valueSerializer: (value, ctx) => /* form value → XML-ready shape; ctx = { field, contentTypesById } */,
			validator: async (value, ctx) => ({ valid: true, messages: [] }) // ctx = { field, signal, siteId, getValue, item }
		}
	}
};
```

`raw` is the element text as a string, never auto-typed (`<count>5</count>` gives `'5'`, not `5`), or the deserialized object for elements with children. When the element is missing and the field has no default value, `raw` is `undefined`, so handle that case. Convert typed values in `valueRetriever`; without one, the control receives the value as-is.

`apiVersion` is optional and currently `1`. Omitting it is treated as `1`, so existing plugins keep registering. Any other value is refused by `registerPlugin` before any registry write (same as a missing `Component` or other invalid control entry). The error names the plugin id and the control type. The whole `registerPlugin` call fails, so nothing from that plugin registers (its other controls, data sources, widgets and locales included), and every field using one of its controls shows the existing load-error placeholder.

Plugin bundles can read the host contract at runtime from `craftercms.formsEngine.controls.apiVersion` (`CONTROL_API_VERSION` on `formsEngineControlsHost`), the same way data-source bundles read `craftercms.formsEngine.dataSources.apiVersion`. When to bump that integer: [§10](#10-plugin-api-versioning).

Lookup order for IO and validators: built-in `valueRetrieverLookup` / `valueSerializersLookup` / the built-in validator table first (`Object.hasOwn`), then plugin contribution for `field.type`. A control type owned by a built-in Forms Engine control or a Type Builder control (such as `variable`, `rte` or `string`) cannot be contributed: `registerPlugin` refuses it, because its hooks would never be used. Required/empty checks stay in `validateFieldValue` (host). FE preloads all `field.properties.plugin` locators via `preloadControlPluginsForFields` (1) before form value parse at bootstrap and (2) again in `useSaveForm` before `buildContentXml`, walking current values so embeds added after open still register serializers. Bootstrap failures are recorded on `StableFormContext.affectedPluginControlFields`; save-time failures update that list and hard-block save (avoids writing unconverted XML shapes).

Eager alternative for UMD loaders: `craftercms.formsEngine.controls.registerDataSourceBindings(type, bindings)` (bindings only; prefer `descriptor.controls` for the component). The form uses the bindings the contribution declares. A contribution that declares none uses the ones registered for its type, in either order: `registerPlugin` does not overwrite them with an empty list. Host also exposes `getValueRetriever` / `getValueSerializer` / `getValidator` for inspection.

**Field chrome.** The host wraps every plugin control in `FormsEngineField` by default, the same component built-in controls use. It reads the field's validity atom and renders the label, the required/invalid indicator, validator messages, the field menu and the inheritance notice. The control renders only its input.

The host generates two ids per field instance and passes them to the control as `inputId` and `labelId`. The wrapper's label points at them (`htmlFor={inputId}`, `id={labelId}`), so put `inputId` on the focusable element. The load-error placeholder wraps itself, and the host never wraps it a second time.

```js
// Default (fieldChrome omitted or true): render only the input.
function MyPicker({ inputId, value, setValue }) {
	return <input id={inputId} value={value} onChange={(e) => setValue(e.target.value)} />;
}
```

To control the whole field, set `fieldChrome: false` on the contribution. The control then renders bare and wraps itself with `craftercms.formsEngine.controls.FormsEngineField`:

```js
const { FormsEngineField } = globalThis.craftercms?.formsEngine?.controls ?? {};
function MyPicker({ field, inputId, labelId, value, setValue }) {
	return (
		<FormsEngineField field={field} htmlFor={inputId} labelId={labelId} sx={{ mt: 1 }} className="my-picker">
			<input id={inputId} value={value} onChange={(e) => setValue(e.target.value)} />
		</FormsEngineField>
	);
}
```

> **Migration.** Controls written before the host wrapped plugin controls wrapped themselves in `FormsEngineField`. They now render two wrappers. Set `fieldChrome: false` on the contribution, or remove the control's own wrapper.

`FormsEngineField` props that are stable for plugins (everything else is host-internal and can change):

| Prop                | Type                                      | Notes                                                                |
| ------------------- | ----------------------------------------- | -------------------------------------------------------------------- |
| `field`             | `Readonly<ContentTypeField>`              | Required. Drives the label, required marker, validity and help text. |
| `children`          | `ReactNode`                               | The input.                                                           |
| `htmlFor`           | `string`                                  | Id of the input the label points at. Pass `inputId`.                 |
| `labelId`           | `string`                                  | Id of the label element. Pass `labelId`.                             |
| `length`, `max`     | `number`                                  | Shows a `length/max` counter.                                        |
| `action`            | `ReactNode`                               | Rendered in the label row.                                           |
| `menu`              | `false`                                   | Hides the field menu.                                                |
| `menuOptions`       | `Array<{ id, text, icon? } \| 'divider'>` | Extra field menu entries.                                            |
| `onMenuOptionClick` | `(e, optionId, closeMenu) => void`        | Called when an extra menu entry is chosen.                           |
| `sx`                | MUI `SxProps<Theme>`                      | Object, function or array. Applied after the host's own styles.      |
| `className`         | `string`                                  | Class name on the wrapper element.                                   |

The default wrapper takes its `sx` from `fieldSx` on the contribution.

> **Outside a form.** `FormsEngineField`, `useFieldValue` and `useFormItemInfo` on `craftercms.formsEngine.controls` load their implementation on first use (`useFormItemInfo` needs a form around it, and throws outside one). A control rendered by a form always has it, so nothing changes for controls. If you render either from somewhere else (for example your own dialog) before any form has been opened, the first render suspends until the code arrives, so put a React `Suspense` boundary above it. Once Forms Engine has loaded (any form has been opened), they render synchronously.

### Control, hook and XML contracts

Everything below is public contract. `ControlProps` and every hook context may gain members. Existing members and their meaning stay stable. `field` and `contentType` are `Readonly` and, for the hooks, frozen at runtime: assigning to a field definition throws.

The types are exported, type-only, from `@craftercms/studio-ui/models` (and `models/PluginDescriptor`): `ControlProps`, `ControlPluginContribution`, `ValueRetriever`, `ValueSerializer`, `Validator`, `ValidatorContext`, `ValidatorResult`, `FieldValidityMessage`, `FormsEngineFieldPublicProps` and `FormItemInfo`. Anything else under `components/FormsEngine` is host-internal.

```ts
import type { ControlProps, Validator } from '@craftercms/studio-ui/models';
```

`ControlProps<V = unknown>`: `value: V`, `setValue(newValue: V)`, `field`, `contentType`, `readonly`, `autoFocus`, `inputId`, `labelId`, and optional `dataSources`. Type a control with its value type, for example `ControlProps<string>`. Built-in props follow the same pattern, such as `NodeSelectorProps` for `ControlProps<NodeSelectorItem[]>`.

When the content type sets Max Length on the field (its `maxlength` property), `field.validations.maxLength` holds `{ id: 'maxLength', value, level: 'required' }`, whatever the control type. Without it, the key is absent. The host does not enforce it for plugin controls: apply it in your `Component` and `validator`. A hand-edited form definition can leave an unusable value there (non-numeric, `0`, negative or fractional, such as `'abc'`). Studio logs a console warning for it once when it parses the content type, not on every render, and treats it as no limit, so do the same: use the value only when it is a positive whole number.

`craftercms.formsEngine.controls.useFormItemInfo()` gives a control the item the form edits, as a frozen `FormItemInfo`: `path` (the item's path, `undefined` while it is being created), `pathInSite` (the folder the item is, or will be, in, without the `/site/website` root and with a leading and a trailing slash, such as `/articles/2020/6/`, the same in both modes) and `mode` (`'create'` or `'edit'`). Inside a repeat item or an embedded component it is the item that contains them, and an existing embedded component is `'edit'`, the same rules a form controller gets. It returns the same object while the item stays the same, so it is safe in effect dependencies. Typical use: a URL or slug control that shows a prefix based on `pathInSite`, and whose validator checks that the URL isn't already used by another item. Validators can't call hooks, so they get the same object as `ctx.item`.

```js
const { useFormItemInfo } = globalThis.craftercms.formsEngine.controls;
// Inside the plugin control component:
const { path, pathInSite, mode } = useFormItemInfo();
```

`ControlPluginContribution<V>` is the typed shape of one `controls` entry: `apiVersion?: 1` (`CONTROL_API_VERSION`, see [§10](#10-plugin-api-versioning)), `Component`, `fieldChrome`, `fieldSx`, `dataSourceBindings`, `valueRetriever`, `valueSerializer` and `validator`. `apiVersion` is typed as `typeof CONTROL_API_VERSION`, so a literal other than the current contract is a compile error for authors who type their entries.

The descriptor's `controls` map holds contributions of different value types, so it does not check an entry's `V` on its own. To have the compiler tie an entry's component, hooks and `V` together, check the entry with `satisfies ControlPluginContribution<V>` (TypeScript), or `/** @satisfies {import('@craftercms/studio-ui/models/PluginDescriptor').ControlPluginContribution<string>} */` on the entry (JavaScript with type checking):

```ts
export default {
	id: 'org.example.my-controls',
	controls: {
		'my-custom-picker': {
			apiVersion: 1,
			Component: MyPicker, // ComponentType<ControlProps<string>>
			validator: (value) => ({ valid: value.length > 2 }) // value is string
		} satisfies ControlPluginContribution<string>
	}
};
```

| Hook              | Signature                                                             | Context (`ctx`)                             |
| ----------------- | --------------------------------------------------------------------- | ------------------------------------------- |
| `valueRetriever`  | `(value, ctx) => V`. Synchronous.                                     | `{ field }`                                 |
| `valueSerializer` | `(value, ctx) => unknown`. Synchronous. Returns an XML builder shape. | `{ field, contentTypesById }`               |
| `validator`       | `(value, ctx) => { valid, messages? }`. May be async.                 | `{ field, signal, siteId, getValue, item }` |

A validator returns `{ valid: boolean, messages?: FieldValidityMessage[] }` and never mutates an argument. The field is valid only when `valid === true`. A result of any other shape is reported in the console and treated as invalid. That includes `messages` that is not an array, or an entry that is not one of the message forms below. Messages show under the field in the order given. A `FieldValidityMessage` is a string, a `react-intl` `MessageDescriptor`, or `[MessageDescriptor, values]`.

A string is shown as is. A descriptor is formatted with `react-intl`, and `values` fills its placeholders. Studio's build adds the `id` to descriptors written in its own source, but a plugin bundle may not use that transform, and `react-intl` refuses to format a descriptor with no `id`. So the host accepts a descriptor with a missing or empty `id` as long as it has a `defaultMessage`. It gives the descriptor an `id` derived from the `defaultMessage`, and the user sees the default message with its values filled in. Give the descriptor an `id` of your own to let it be translated. A descriptor with neither a non-empty `id` nor a `defaultMessage`, with a non-string `id` or `defaultMessage`, or a tuple whose `values` is not an object, is malformed. A malformed message never reaches the field. The whole result is treated as a failed validator, described below.

- `ctx.field` is the same field definition the `Component` receives, including `field.validations.maxLength` when Max Length is set (see `ControlProps` above).
- `ctx.signal` is an `AbortSignal` that aborts when this validation run is superseded before it settles. This can happen when the value changes, when a value read through `getValue` changes, or when the form's relevance changes. So `signal.aborted` can be `true` while your own value is unchanged. Pass it to `fetch` or any abortable call. The result of a superseded run is discarded: the field shows, and a save waits for, the result of the latest run, so a validator that stops when aborted never leaves the field invalid.
- The validator runs again on every value change, with no debounce from the host. A validator that calls the server should wait for a pause in typing (for example a short timer that `ctx.signal` cancels) before it sends the request, and pass `ctx.signal` to that request.
- `ctx.getValue(fieldId)` returns the current value of a field that lives next to the one being validated, or `undefined` for an id that level does not have. For a top-level field that is the open form's fields. For a field inside a repeat item it is that item's fields, and for a field inside an embedded component it is that component's fields. A nested field never sees the page's values, so the same data gets the same verdict whether the item is validated from its parent or in its own form. Reading a field makes this field validate again when that field changes. The file name is the `file-name` field, so `ctx.getValue('file-name')` returns it in a top-level form, and editing it validates only the validators that read it this way.
- `ctx.item` is the item the field belongs to, `{ path, pathInSite, mode }`, read only and frozen: the same object `useFormItemInfo()` returns (see above). Use it to tell a new item from an existing one, for example to skip the item's own `path` when checking that a value isn't already used by another item. When the parent form validates a repeat item or an embedded component in place, `ctx.item` is the parent's item, its `mode` included; only a component opened in its own form gets that form's `mode`.
- A validator that throws, rejects, or returns a malformed result is treated as invalid, so a failed request does not break form validation. The detail goes to the console and the user sees a generic message under the field: "This value couldn't be validated. Try again or contact your administrator." An intentional `{ valid: false }` is not a failure and shows only the messages you return. A validator that fails with an `AbortError` while `ctx.signal` is aborted is neither logged nor shown: that run was superseded and its outcome is discarded. In every other case the host logs the failure and shows the message, including a validator that aborts its own controller, and an `AbortError` while `ctx.signal` is not aborted.
- A `valueRetriever` that throws is reported in the console, naming the plugin and the field, and that field alone gets its raw value, so the rest of the form still loads. A `valueSerializer` that throws is not recovered from, because a fallback would write XML that does not hold what the author entered: the save stops with an error that names the field and the plugin.
- The `field` a hook receives, and the `contentTypesById` a serializer receives, are frozen. The host objects published on `craftercms.formsEngine` (`controls`, `dataSources`, `formControllers`) are frozen too, and `getControl`, `getDataSourceBindings` and `dataSources.get` / `getAll` return read-only entries, so one plugin cannot change what another plugin or a built-in sees.
- A message descriptor you do not give an `id` gets one derived from its `defaultMessage` (a 32-bit hash). Do not rely on that id staying the same across releases. Give the descriptor your own `id` if it must be translated or referenced.
- Required and empty checks run first and are host-owned. The validator does not run for a required field that is empty.
- The host passes plugins nothing else. Internals such as the form controller's relevance deny-list are not part of the context.

Serializers return the shape the XML builder renders. The special keys it reads are exported constants, and the host publishes them at `craftercms.formsEngine.controls.xmlKeys` for bundles that cannot import host modules. If the XML parser changes, the host maps these keys, so plugin code keeps working.

| Constant (`lib/controlValueTypes.ts`) | Runtime (`xmlKeys.`) | Value           | Meaning                                                                             |
| ------------------------------------- | -------------------- | --------------- | ----------------------------------------------------------------------------------- |
| `XML_ATTRIBUTE_PREFIX`                | `attributePrefix`    | `'@:'`          | Key prefix that renders an attribute. `{ '@:inline': true }` gives `inline="true"`. |
| `XML_CDATA_KEY`                       | `cdata`              | `'__cdata__'`   | The value is emitted in a CDATA section. `{ __cdata__: html }`.                     |
| `XML_TEXT_KEY`                        | `text`               | `'#text'`       | The text node next to attributes. `{ '@:flag': true, '#text': 'x' }`.               |
| `XML_LIST_ITEM_KEY`                   | `listItem`           | `'item'`        | An array under this key renders repeated `<item>` elements. `{ item: [...] }`.      |
| `XML_ITEM_LIST_ATTRIBUTE`             | `itemListAttribute`  | `'@:item-list'` | Marks a `{ item: [...] }` list as an item list.                                     |

Missing for a complete extension contract:

- additional XML fields/attributes;
- migrations/versioning;
- optional descriptor for TB property editing (should mirror `dataSourceBindings` for the DS property UI);
- explicit lifecycle beyond React render/unmount.

### TB2 controls: plugin coordinates on insert

TB2 reads control entries/descriptors from the `ContentTypeManagement` widget in `ui.xml`. When inserting a field or data source from a catalog entry that includes `<plugin>`, `EditTypeView` copies coordinates onto `field.properties.plugin` or `DataSource.plugin` (mapping `id`→`pluginId`, `fileName`→`filename`). Descriptor lookup is code-first on every path: a built-in type wins over a plugin or site config entry with the same id (see [§2.1](#21-project-plugin-package)).

Remaining gaps:

- a general `PluginDescriptor.widgets` control is not connected to FE's control resolver.

### FE2 data sources: runtime + built-in modules

FE2 ships the platform and built-in modules under `components/FormsEngine/dataSources/`:

- `DataSourceModule` is a versioned factory registered by DS type;
- a form-definition `DataSource` is a configured instance record, not executable UI;
- modules advertise interfaces/capabilities and create instances with actions plus optional `list`/`edit`/`refreshItem`;
- controls receive ordered, resolved records/actions through `ControlProps.dataSources`;
- built-in controls declare bindings in `controlDataSourceBindings`; **plugin controls declare bindings on `descriptor.controls[type].dataSourceBindings`** (or register via `craftercms.formsEngine.controls`);
- built-ins register into `dataSourceModuleRegistry` at platform init;
- **plugin DS types** are contributed on `PluginDescriptor.dataSources`; `importPlugin` → `registerPlugin` installs them (same path as widgets). `loadDataSourceModule` only demand-loads the locator then looks up by `record.type` — it is not a parallel plugin system;
- **plugin control types** are contributed on `PluginDescriptor.controls`; same `importPlugin` → `registerPlugin` path. `controlPluginLoader` demand-loads then looks up by `field.type`;
- host registry surface: `window.craftercms.formsEngine.dataSources` / `.controls` — for built-ins/tests/UMD; plugin authors export a descriptor;
- platform ops for modules: `ctx.services` = `DataSourceServices` (browse/search/upload/createContent) — closed host API;

Most modules return actions whose `run(ctx, { target? })` calls shared services. The host groups standard actions by binding + intent, but every concrete `DataSourceActionChoice` retains its resolved owning action. One choice runs immediately; multiple choices open a picker. Custom React `MenuItem`/`Dialog` actions remain standalone instead of being flattened into standard groups.

Action ids must be unique within a configured datasource instance. Resolution stamps the stable cross-instance key `dataSourceId::actionId`. Create actions may expose multiple typed targets; `createContent` resolves after nested-form save/cancel so the selected action returns a semantic item selection.

The runtime retains the source datasource on the resolved action/choice. Node-selector items added through an action get that datasource's id in the `datasource` XML attribute, as in FE1, and existing item attributes are kept on save. XB inserts write the attribute only when exactly one `components` datasource of the field allows the inserted type in that mode; otherwise it is left off.

### Form controllers

`form-controller.js` is a **content-type-local** extension, not a `PluginDescriptor` / control / DS plugin.

**Design (decided):** see main doc [`type-builder-forms-engine.md` §5.9](type-builder-forms-engine.md). Summary:

- Gate: `hasJsController` / `<controller>`.
- File on disk: `/config/studio/content-types/{contentTypeId}/form-controller.js`.
- Load: authenticated `form_controller` API → ESM via Blob URL; FE2 owns this in a dedicated loader called from form bootstrap (not `importPlugin` / plugin file URLs).
- Export: `{ apiVersion, initialize?, isFieldRelevant?, onBeforeSave? }` — all hooks may be async; host awaits. Missing `apiVersion` counts as `1`. Versioning: [§10](#10-plugin-api-versioning). FE1 `moduleLoaded('{typeId}-controller', Class)` scripts are not compatible.
- Host context: narrow read/write API over form values and type metadata (not the YUI form object). See main doc §5.9 for `onFieldChange` / `fieldChanges`, `notify`, and the save-result shape. `fieldChanges` is a read-only observable of `{ fieldId, value }` that completes on teardown; use `onFieldChange` for a simple callback and `fieldChanges` to compose with `craftercms.libs.rxjs` operators. The TSDoc in `formControllers/types.ts` is the authoritative contract and is copied into the emitted `.d.ts` files.
- Project plugins may ship the type folder including the file; runtime still loads by content-type id.

**Implementation:** landed in `FormsEngine/formControllers/`. TB Form Controller property edits `form-controller.js` (separate from Groovy). Worked example: main doc §5.9.

## 6.1 FE1 → FE2 data-source migration notes

Legacy YUI data sources (`CStudioForms.Datasources.*`) are **not** loadable as FE2 modules. Migrate by rewriting behavior as a `DataSourceModule` (how FE1 loaded and used them: [Appendix A.2](type-builder-forms-engine.md#a2-fe1-runtime-controls-data-sources-load-quirks) of the main doc; overall mapping: [A.5](type-builder-forms-engine.md#a5-fe1-to-fe2-parity-map)):

| FE1 concern                | FE2 equivalent                                                               |
| -------------------------- | ---------------------------------------------------------------------------- |
| `getInterface` / `getName` | `module.interfaces` / `module.type`                                          |
| `getSupportedProperties`   | TB descriptor (code or `ui.xml`)                                             |
| `add(control)` menu DOM    | `instance.getActions(ctx)` → control renders menu                            |
| `insertImage/VideoAction`  | owner-bound choice → `action.run(ctx, { target? })` → `DataSourceSelection`  |
| `getList(callback)`        | `instance.list(ctx)`                                                         |
| `edit(key)`                | `instance.edit(selection, ctx)` only when real                               |
| Studio Operations dialogs  | `ctx.services.browseFiles/search/upload/createContent`                       |
| Script `moduleLoaded`      | `registerPlugin` → `descriptor.dataSources` (demand-load via `importPlugin`) |

Control plugins that bind DS must declare `dataSourceBindings` on the control contribution (or call `craftercms.formsEngine.controls.registerDataSourceBindings`). Do not `switch (ds.type)` inside controls.

Remote S3/WebDAV modules that lack platform services throw visibly via `unsupportedRemoteError` rather than silently omitting menu entries.

## 7. Design requirements derived from the plugin ecosystem

1. **Installation and runtime must agree.** `form-control` and `form-datasource` auto-wiring writes into the `ui.xml` Type Builder catalog. Installation rejects an entry that is not a `<control>` / `<dataSource>` with a non-blank `id` and a `<descriptor>`. Entries already stored in `site-config-tools.xml` are not moved by installation.
2. **Keep package, asset, runtime, and type identities explicit.** Persist a normalized locator rather than relying on naming coincidence.
3. **Use one modern plugin format.** Every authoring extension (widgets, libs, FE controls, FE data sources) is a `PluginDescriptor` bundle loaded through `importPlugin` / `registerPlugin`. Do not invent a parallel “DS module file” or “control component file” packaging model; contributions are fields on the descriptor (see §9).
4. **Preserve Studio host externals.** Publish the supported host API surface and avoid bundling duplicate React/MUI/Redux.
5. **Make DS behavior pluggable.** Model capabilities independently from concrete DS ids and let plugins register `DataSourceModule`s through the descriptor.
6. **Pair TB descriptors with FE implementations.** A plugin should be able to supply catalog metadata, property editor schema/defaults, runtime code, and serialization hooks coherently.
7. **Round-trip locators losslessly.** Control and DS plugin records must survive parse → edit → serialize unchanged.
8. **Version contracts.** See [§10](#10-plugin-api-versioning). Each FE contract version is a single integer, separate from the package's `crafterCmsVersions` range.
9. **Failure isolation and cache invalidation.** Plugins need load/runtime error boundaries and a development-time way to refresh cached modules.
10. **Security.** Plugin code executes with Studio privileges; installation permissions, asset origin, CSP, auth, and trust boundaries are architectural concerns.
11. **Migration.** Installing a legacy FE1 control/DS package whose installation element has no catalog `id`, no `<descriptor>`, or a name other than `<control>` / `<dataSource>` is rejected until the package is converted. Sites that already have those entries only in `site-config-tools.xml` still need a conversion story.
12. **Support lib-style plugins.** Bundles that contribute `utils` / shared runtime APIs must load and publish without requiring a rendered widget (see §9).

## 8. Key source paths

Studio:

- `ui/app/src/services/plugin.ts`
- `ui/app/src/components/Widget/Widget.tsx`
- `ui/app/src/models/PluginDescriptor.ts`
- `ui/app/src/models/PluginFileBuilder.ts`
- `ui/app/src/components/FormsEngine/lib/renderControl.tsx`
- `ui/app/src/components/FormsEngine/dataSources/*`
- `ui/app/src/components/FormsEngine/dataSourceHooks/*`
- `ui/app/src/components/ContentTypeManagement/components/EditTypeView.tsx`
- `ui/app/src/components/ContentTypeManagement/proposal.xml`
- `static-assets/components/cstudio-common/common-api.js` — shared `Module` protocol
- Legacy FE/TB sources (removed in [#9197](https://github.com/craftersoftware/craftercms/issues/9197)): explained in [Appendix A](type-builder-forms-engine.md#appendix-a--legacy-fe1tb1-reference-historical-removed-in-9197) of the main doc (see also its §2 / §5.2 / §5.3). The last commit that still had the files is [`4a6b57d9`](https://github.com/craftersoftware/craftercms/tree/4a6b57d91ff816d7d7d731c70a87266e93dc06d3/studio-ui/static-assets/components) (`forms-engine.js`, `content-types.js`, `cstudio-forms/{controls,data-sources}/*`)

Examples:

- `/Users/rart/Workspace/authoring-ui-plugin-examples/craftercms-plugin.yaml`
- `/Users/rart/Workspace/authoring-ui-plugin-examples/examples/component-library/`
- `/Users/rart/Workspace/authoring-ui-plugin-examples/examples/forms-engine/`
- `/Users/rart/Workspace/authoring-ui-plugin-examples/authoring/`
- `docs/fe2-control-plugin-single-model-implementation.md` — control convergence handoff (implemented)

## 9. Design: single plugin model, lib plugins, FE contributions

**Status:** DS + control contribution paths implemented (2026-07-31). Eager lib-only load + `craftercms.plugins.utils` publish remain open.

### 9.1 Decision: one plugin model

Do **not** introduce a second kind of “FE module plugin” packaged or loaded differently from Studio UI plugins.

| Concept                                           | Role                                                                                                  |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Project plugin package (`craftercms-plugin.yaml`) | Install/copy assets + XML auto-wire                                                                   |
| `PluginDescriptor` bundle                         | **The** runtime unit: widgets, utils, FE data sources, FE controls                                    |
| `DataSourceModule`                                | Behavior factory registered **by** a plugin (or by Studio for built-ins) — not a separate load format |
| `DataSourceServices` (`ctx.services`)             | Closed **host** Studio ops — not where plugins publish underscore-style helpers                       |

Form-definition `<plugin>` locators keep pointing at a JS file URL. That file’s default/`plugin` export must be a `PluginDescriptor`. FE resolves DS behavior by `record.type` after the descriptor has been registered — same as widgets resolve by widget id after registration.

Plugins **export** contributions; they do **not** call `register` / `registerPlugin` themselves. The host (`importPlugin` → `registerPlugin`) owns registration so developers cannot forget a side-effect call and so double-registration cannot depend on load order.

### 9.2 Scenario: underscore-style shared lib

**Plugin A** exports helpers many other plugins need. **Plugins B/C** are DS (or control) bundles that call those helpers.

Target flow:

1. A is installed as a normal project plugin and declared for **eager** (or on-demand) load in site config — **no widget required**.
2. `importPlugin(A)` → `registerPlugin` stores `A.utils` on the descriptor (already); expose via a host map when needed.
3. B/C load as `PluginDescriptor`s; their factories/`create`/`run` read A via the host map (or, later, AMD/`define` deps once plugin ids are resolvable there).
4. B/C’s `dataSources` entries register into `dataSourceModuleRegistry` like built-ins (**done**).

What does **not** happen: A does not extend `DataSourceServices`; B does not `import()` a bare `DataSourceModule` file that bypasses the descriptor.

### 9.3 `PluginDescriptor` contributions

```ts
interface PluginDescriptor {
	id: string;
	locales?: Record<string, object>;
	widgets?: Record<string, WidgetRecord>; // optional — Studio shell widgets
	scripts?: Array<string | object>;
	stylesheets?: Array<string | object>;
	utils?: Record<string, unknown>; // stored on register; host publish/eager-load TBD
	dataSources?: Record<string, DataSourceModule>; // key = DS type id — installed by registerPlugin ✓
	controls?: Record<string, ControlPluginContribution<AnyValue>>; // key = control type id (= field.type) — installed by registerPlugin ✓
}

interface ControlPluginContribution<V = unknown> {
	apiVersion?: typeof CONTROL_API_VERSION; // optional; missing counts as CONTROL_API_VERSION (1). Any other value is refused.
	Component: ComponentType<ControlProps<V>>;
	dataSourceBindings?: DataSourceBinding | readonly DataSourceBinding[];
	fieldChrome?: boolean; // optional; default true wraps Component in FormsEngineField
	fieldSx?: SxProps<Theme>; // optional sx for the default wrapper
	valueRetriever?: ValueRetriever<V>; // optional XML → form value: (value, { field }) => V. `value` is a string (never auto-typed), an object for elements with children, or undefined when absent with no default
	valueSerializer?: ValueSerializer<V>; // optional form value → XML shape: (value, { field, contentTypesById }) => unknown
	validator?: Validator<V>; // optional type-specific: (value, { field, signal, siteId, getValue, item }) => { valid, messages? }
}
```

`registerPlugin` (current):

1. Validates and installs `dataSources` into `dataSourceModuleRegistry` (before committing the plugin id). An `apiVersion` other than `1` throws and installs nothing from that call. The error names the plugin id and the data-source type. Missing `apiVersion` counts as `1`.
2. Validates and installs `controls` into the control contribution registry + binding registry (including optional `apiVersion`, `valueRetriever` / `valueSerializer` / `validator`). An `apiVersion` other than `1` throws and installs nothing from that call. Missing `apiVersion` counts as `1`.
3. Stores the descriptor (including `utils`) in the plugins map.
4. Registers widgets, locales, scripts/stylesheets as before.
5. `widgets` may be omitted (lib / FE-only bundles).

### 9.4 Load lifecycle

| Trigger                    | When                                                              | Status                                                                            |
| -------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Demand (DS)**            | FE needs `record.type` not in registry and `record.plugin` is set | **Done** — `loadDataSourceModule` → `importPlugin` → type lookup                  |
| **Demand (control)**       | Field has `properties.plugin`                                     | **Done** — `controlPluginLoader` → `importPlugin` → `controls[field.type]` lookup |
| **Demand (widget)**        | `<Widget plugin={…}>` missing from `components`                   | **Done** (existing)                                                               |
| **Eager / site libraries** | Studio boot or site switch                                        | **Open** — needed for lib-only plugins without dummy widgets                      |

### 9.5 FE DS resolution

```text
record.type → registry.get(type)
  if miss && record.plugin → importPlugin(locator) → registerPlugin → registry.get(type)
  if still miss → error (plugin loaded but type not in descriptor.dataSources)
```

Built-ins call `registerDataSourceModule` at platform init. Externally authored DS types always arrive through a descriptor.

### 9.6 FE control resolution

```text
field.type → getRegisteredControlContribution(type)
  if miss && field.properties.plugin → importPlugin(locator) → registerPlugin → lookup again
  if still miss → error (plugin loaded but type not in descriptor.controls)
```

Implemented in `controlPluginLoader.ts`, mirroring `loadDataSourceModule`. Plugins export a `PluginDescriptor`; there is no bare default React component export for control plugins.

**Key invariant:** `PluginDescriptor.controls` map keys **must equal** `field.type` for fields that reference the plugin locator.

Handoff (historical): [`fe2-control-plugin-single-model-implementation.md`](fe2-control-plugin-single-model-implementation.md).

### 9.7 Non-goals / trust

- Plugins do not inject into `DataSourceServices`.
- No `eval` of util strings; utils are JS exports from the trusted plugin origin.
- Eager lib lists (when added) are site admin configuration (same trust class as `ui.xml` widgets).
- Plugins are trusted code from the plugin origin. Frozen hosts, read-only registry entries and frozen field definitions protect against accidents and one plugin changing what another sees. They are not a security boundary.

### 9.8 Remaining implementation

1. ~~Control plugins on descriptor~~ — **done** (2026-07-31).
2. Eager library declarations in `ui.xml` (or equivalent) and boot-time `importPlugin`.
3. Publish `utils` on a stable host path (e.g. `craftercms.plugins[id]`).
4. Optional AMD resolution of `plugin:<id>` deps.

## 10. Plugin API versioning

Each FE2 contract has its own version: one positive integer, not semver. The number says which contract a plugin was written against, so the host can accept it, adapt it, or reject it. The three contracts change independently.

| Contract             | Constant                                                    | Now | Missing `apiVersion` | Read at runtime                                     |
| -------------------- | ----------------------------------------------------------- | --- | -------------------- | --------------------------------------------------- |
| Control contribution | `CONTROL_API_VERSION` in `FormsEngine/types.ts`             | `1` | Counts as `1`        | `craftercms.formsEngine.controls.apiVersion`        |
| Data-source module   | `DATA_SOURCE_API_VERSION` in `dataSources/types.ts`         | `1` | Counts as `1`        | `craftercms.formsEngine.dataSources.apiVersion`     |
| Form controller      | `FORM_CONTROLLER_API_VERSION` in `formControllers/types.ts` | `1` | Counts as `1`        | `craftercms.formsEngine.formControllers.apiVersion` |

Bump a constant only when that contract breaks: a prop or hook argument is removed, renamed, or retyped, or a return value's shape or meaning changes.

An additive, compatible change does not bump it. A new optional prop, or a new optional `ctx` or host member, is detected by checking that the member exists. Older plugins ignore it.

There is no minor or patch component. A feature a plugin needs is either detected on the host, or required by the package's `crafterCmsVersions` list in `craftercms-plugin.yaml` (major, minor, and patch). A patch does not change one of these contracts.

The host knows which integers it supports. Today that is `1` for each contract. A missing `apiVersion` counts as `1` on all three. There is no adapter yet. A later bump may keep an adapter for the previous integer while it is deprecated, or reject at load instead of failing later. A rejection through `registerPlugin` names the plugin id and the control or data-source type. A direct `craftercms.formsEngine.dataSources.register(module)` call is rejected too, but the error names only the type. A form-controller rejection names the content type id.

What the code does now:

- Controls. `registerPlugin` uses `apiVersion ?? CONTROL_API_VERSION`. Any other value throws before registry writes, so nothing from that plugin is registered. The error names the plugin id and the control type.
- Data sources. `validateDataSourceModule`, called from `registerPlugin` before any registry write, uses `apiVersion ?? DATA_SOURCE_API_VERSION`. Any other value throws and names the plugin id and the data-source type, so nothing from that plugin is registered. A direct `dataSources.register` call uses the same rule and names only the type.
- Form controllers. The loader uses `apiVersion ?? FORM_CONTROLLER_API_VERSION`. Any other value is not used. The form continues with no controller. The console error names the content type id. The host publishes the constant as `craftercms.formsEngine.formControllers.apiVersion`.
