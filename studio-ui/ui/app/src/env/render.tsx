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

import React, { ComponentProps, ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import type { CrafterCMSNextBridge as CrafterCMSNextBridgeComponent } from '../components/CrafterCMSNextBridge/CrafterCMSNextBridge';
import { components } from './studioUI';

export type RenderOptions = Omit<ComponentProps<typeof CrafterCMSNextBridgeComponent>, 'children'>;

/**
 * Renders a component into a page that isn't a React app, inside the providers Studio components need (store, theme,
 * i18n, snackbars and dialogs).
 * @param container The element, or a selector for it
 * @param component A component, or the name of one in `craftercms.components`
 * @param props The props for the component
 * @param options The props for CrafterCMSNextBridge, e.g. `{ mountCssBaseline: false }`
 */
export async function render(
	container: string | Element,
	component: string | ComponentType<Record<string, unknown>>,
	props: Record<string, unknown> = {},
	options: RenderOptions = {}
): Promise<{ unmount(): void }> {
	const element = typeof container === 'string' ? document.querySelector(container) : container;
	if (!element) {
		throw new Error(`craftercms.render: container "${container}" was not found.`);
	}
	const Component: ComponentType<Record<string, unknown>> =
		typeof component === 'string' ? components[component] : component;
	if (!Component) {
		throw new Error(`craftercms.render: component "${component}" is not in craftercms.components.`);
	}
	// Imported dynamically because CrafterCMSNextBridge imports `env/craftercms`, which imports this module.
	const { CrafterCMSNextBridge } = await import('../components/CrafterCMSNextBridge/CrafterCMSNextBridge');
	const root = createRoot(element);
	root.render(
		<CrafterCMSNextBridge {...options}>
			<Component {...props} />
		</CrafterCMSNextBridge>
	);
	return { unmount: () => root.unmount() };
}
