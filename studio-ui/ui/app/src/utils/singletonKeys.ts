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

/** One code editor per path. An empty path is not a singleton. */
export function getCodeEditorSingletonKey(path?: string | null): string | undefined {
	return path ? `CodeEditorDialog:${path}` : undefined;
}

/** One form per path. An empty path is not a singleton. */
export function getFormsEngineSingletonKey(path?: string | null): string | undefined {
	return path ? `FormsEngineDialog:${path}` : undefined;
}

/**
 * The stack id of the dialog a legacy `SHOW_*`, `UPDATE_*` or `CLOSE_*` dialog action targets (`state/epics/mappedDialogs.ts`).
 * Part of the plugin contract through `utils/dialogs`.
 */
export function generateDialogId(dialogType: string) {
	return dialogType.replace(/SHOW_|CLOSE_|UPDATE_/g, '');
}

/**
 * The newest stack item opened by a shim id. An open instance wins over one that is only fading out.
 * `id === key` covers an item pushed before `legacyKey` was recorded.
 */
export function selectLatestLegacyDialog(
	state: { dialogStack: { ids: string[]; byId: Record<string, { id: string; legacyKey?: string; props?: unknown }> } },
	key: string
): { id: string; legacyKey?: string; props?: unknown } | undefined {
	let latest: { id: string; legacyKey?: string; props?: unknown } | undefined;
	let latestOpen: { id: string; legacyKey?: string; props?: unknown } | undefined;
	for (const id of state.dialogStack.ids) {
		const item = state.dialogStack.byId[id];
		if (!item || (item.legacyKey !== key && item.id !== key)) continue;
		latest = item;
		if ((item.props as { open?: boolean } | undefined)?.open !== false) latestOpen = item;
	}
	return latestOpen ?? latest;
}
