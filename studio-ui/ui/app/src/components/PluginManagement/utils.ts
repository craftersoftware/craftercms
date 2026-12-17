/*
 * Copyright (C) 2007-2026 Crafter Software Corporation. All Rights Reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License version 3 as published by
 * the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */

/**
 * How Plugin Management knows what an installed plugin was built for (craftersoftware/craftercms#9655, spec W2):
 * from the plugin's own code when it is loaded (the registry record), and otherwise from the build manifest the
 * preset wrote beside the entry file, without loading any plugin code.
 */
import type { PluginRecord } from '../../models/Plugin';
import type PluginFileBuilder from '../../models/PluginFileBuilder';
import type { PluginBuildInfo, PluginDescriptor } from '../../models/PluginDescriptor';
import { DEFAULT_PLUGIN_FILE_NAME } from '../../utils/constants';

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds the build manifest (`<file>.stamp.json`, written by `@craftercms/vite-plugin-studio` beside each entry file)
 * among the files an installed plugin copied, as the builder `fetchPluginStamp` needs. The installed path is
 * `<plugin folder>/<plugin id as a path>/<type>/<name>/<file>` (`studio.configuration.plugin.base.pattern` in
 * studio-config.yaml), which is how the type and name are known without loading anything. All entries of a build
 * carry the same build info; the manifest of Studio's default entry file (`index.js`) is preferred when there are
 * several. `undefined` for a plugin built without the preset.
 */
export function getPluginStampBuilder(site: string, plugin: PluginRecord): PluginFileBuilder | undefined {
	const idPath = escapeRegExp(plugin.id.replace(/\./g, '/'));
	const pattern = new RegExp(`/${idPath}/([^/]+)/([^/]+)/(.+)\\.stamp\\.json$`);
	const builders = (plugin.files ?? []).flatMap(({ path }) => {
		const match = pattern.exec(path);
		return match ? [{ site, type: match[1], name: match[2], file: match[3], id: plugin.id }] : [];
	});
	return builders.find((builder) => builder.file === DEFAULT_PLUGIN_FILE_NAME) ?? builders[0];
}

/**
 * The build info of a loaded plugin file that belongs to the installed plugin `installId` (the id of its
 * `craftercms-plugin.yaml`, which Plugin Management lists), found by the `build.pluginId` the preset stamps rather
 * than by descriptor id. A bundle keeps the id its author wrote (decision D-55), so one package can register under
 * other ids than its own, and another package's descriptor can use this one's id. A plugin built without the preset
 * has no build info, loaded or not.
 */
export function loadedBuildOfInstall(
	loaded: Iterable<PluginDescriptor>,
	installId: string
): PluginBuildInfo | undefined {
	for (const descriptor of loaded) if (descriptor.build?.pluginId === installId) return descriptor.build;
	return undefined;
}

/**
 * Reads the manifests of the listed plugins whose code hasn't registered build info. No request is made for a plugin
 * whose installed files have no manifest (built without the preset): it shows as Unknown. `fetchStamp` is
 * `fetchPluginStamp`, which keeps every answered manifest until Plugin Management installs or uninstalls a plugin
 * (`forgetPluginStamps`; a read that got no answer is asked again next time), and which never rejects (any failure, including its timeout, resolves `undefined`).
 *
 * `onBuilds` always gets the whole table for this list, starting with an empty one: the builds of an earlier list are
 * dropped, so a plugin that was uninstalled and reinstalled without a manifest shows as Unknown again instead of
 * keeping its previous installation's build. With the table comes `pending`, the ids whose manifest is still being
 * read: until a read settles, the plugin's build is not known yet, which Plugin Management shows as loading rather
 * than as Unknown, since Unknown means "built without the preset" and a slow read can take up to the stamp timeout
 * (`PLUGIN_STAMP_TIMEOUT_MS`) before the real build appears (craftersoftware/craftercms#9655, spec W2). Every read
 * settles, so every id leaves `pending`. Returns a function that stops reporting, for an effect's cleanup (the list
 * changed, or the view unmounted), so a request of an earlier list never lands in a later one.
 */
export function loadManifestBuilds(
	site: string,
	plugins: PluginRecord[],
	loadedBuildOf: (id: string) => PluginBuildInfo | undefined,
	fetchStamp: (builder: PluginFileBuilder) => Promise<PluginBuildInfo | undefined>,
	onBuilds: (builds: Record<string, PluginBuildInfo>, pending: string[]) => void
): () => void {
	let cancelled = false;
	let builds: Record<string, PluginBuildInfo> = {};
	const pending = new Set<string>();
	plugins.forEach((plugin) => {
		const builder = !loadedBuildOf(plugin.id) && getPluginStampBuilder(site, plugin);
		if (!builder) return;
		pending.add(plugin.id);
		fetchStamp(builder).then((stamp) => {
			if (cancelled) return;
			// Reported even without a stamp, so the plugin leaves `pending` and shows as Unknown.
			pending.delete(plugin.id);
			if (stamp) builds = { ...builds, [plugin.id]: stamp };
			onBuilds(builds, [...pending]);
		});
	});
	// The first report comes after every read has started, so it already lists them all as pending.
	onBuilds(builds, [...pending]);
	return () => {
		cancelled = true;
	};
}
