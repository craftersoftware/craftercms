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

import { useStore as useJotaiStore } from 'jotai';
import { useEffect, useState } from 'react';
import type { FormsEngineAtoms } from './formsEngineContext';
import { XmlKeys } from './formConsts';
import {
	missingMinimumSaveRequirements,
	sameMinimumSaveRequirements,
	type MinimumSaveRequirement
} from './minimumSaveRequirements';
import { invalidFieldReadDebounceMs } from './useInvalidFieldIds';

/** Shared empty list. Returned whenever nothing is missing so subscribers see one reference. */
const EMPTY_MINIMUM_SAVE_REQUIREMENTS: MinimumSaveRequirement[] = Object.freeze([]) as MinimumSaveRequirement[];

/**
 * Live list of what the save would refuse to write without. Empty means the minimum is met.
 * Subscribes only to the file-name validity atom (when not embedded) and the internal-name value atom.
 * The first read for a form, and the first settled file-name verdict, recomputeMissing immediately; later changes wait
 * out the same pause as the invalid-field alert ({@link invalidFieldReadDebounceMs}) so the banner's variant
 * stays in step. A pending or rejected file-name check keeps the last verdict and does not block internal-name.
 */
export function useMinimumSaveRequirements(
	atoms: FormsEngineAtoms | null | undefined,
	flags: { isRepeatMode: boolean; isEmbedded: boolean; hasInternalNameField: boolean }
): MinimumSaveRequirement[] {
	const { isRepeatMode, isEmbedded, hasInternalNameField } = flags;
	const jotai = useJotaiStore();
	const [state, setState] = useState<{
		atoms: FormsEngineAtoms | null | undefined;
		missing: MinimumSaveRequirement[];
	}>({ atoms, missing: EMPTY_MINIMUM_SAVE_REQUIREMENTS });

	useEffect(() => {
		if (!atoms || isRepeatMode) return;
		let cancelled = false;
		let fileNameValid = true;
		let lastList: MinimumSaveRequirement[] | undefined;
		let timer: number | undefined;

		const fileNameAtom = isEmbedded ? undefined : atoms.validationByFieldId?.[XmlKeys.fileName];
		const internalNameAtom = atoms.valueByFieldId?.[XmlKeys.internalName];

		const recomputeMissing = () => {
			if (cancelled) return;
			const next = missingMinimumSaveRequirements({
				isRepeatMode: false,
				isEmbedded,
				fileNameValid,
				internalName: internalNameAtom ? jotai.get(internalNameAtom) : undefined,
				hasInternalNameField
			});
			const list = next.length === 0 ? EMPTY_MINIMUM_SAVE_REQUIREMENTS : next;
			if (lastList && sameMinimumSaveRequirements(lastList, list)) return;
			lastList = list;
			setState((current) =>
				current.atoms === atoms && sameMinimumSaveRequirements(current.missing, list)
					? current
					: { atoms, missing: list }
			);
		};

		const schedule = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(recomputeMissing, invalidFieldReadDebounceMs);
		};

		const readFileName = (immediate: boolean) => {
			if (!fileNameAtom) return;
			const pending = jotai.get(fileNameAtom);
			void pending.then(
				(result) => {
					if (cancelled || jotai.get(fileNameAtom) !== pending) return;
					fileNameValid = result.isValid;
					if (immediate) recomputeMissing();
					else schedule();
				},
				(error) => {
					if (cancelled || jotai.get(fileNameAtom) !== pending) return;
					// A plugin validator can reject. Keep the last verdict; log each failed run once.
					console.error(error);
				}
			);
		};

		// First read applies immediately; later edits wait out the display pause.
		recomputeMissing();
		readFileName(true);

		const unsubFileName = fileNameAtom ? jotai.sub(fileNameAtom, () => readFileName(false)) : undefined;
		const unsubInternalName = internalNameAtom ? jotai.sub(internalNameAtom, schedule) : undefined;

		return () => {
			cancelled = true;
			window.clearTimeout(timer);
			unsubFileName?.();
			unsubInternalName?.();
		};
	}, [atoms, hasInternalNameField, isEmbedded, isRepeatMode, jotai]);

	if (!atoms || isRepeatMode || state.atoms !== atoms) return EMPTY_MINIMUM_SAVE_REQUIREMENTS;
	return state.missing;
}
