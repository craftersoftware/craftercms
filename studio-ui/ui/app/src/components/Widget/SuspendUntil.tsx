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

import { type ReactNode, use } from 'react';

/**
 * Renders `children` once `promise` has settled, suspending in the nearest Suspense boundary until then (a rejection
 * goes to the nearest error boundary). `promise` must be the same object across renders, e.g. a cached load.
 *
 * Widget uses it to wait for the icon table of the component registry before choosing between the registry and a
 * widget's plugin (craftersoftware/craftercms#9658, W11). It is a component of its own, in its own module, rather than
 * a `use()` call in Widget: that keeps Widget free of hooks beyond `useIntl`, so its plugin-loading branch, which
 * creates and caches `lazy()` components during render by design, is not reported by the React Compiler lint rules.
 */
export function SuspendUntil({ promise, children }: { promise: Promise<unknown>; children: ReactNode }) {
	use(promise);
	return children;
}

export default SuspendUntil;
