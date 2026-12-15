/*
 * Copyright (C) 2007-2022 Crafter Software Corporation. All Rights Reserved.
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

import React, { ComponentType, ElementType, lazy, memo } from 'react';
import { SuspendUntil } from './SuspendUntil';
import NonReactWidget from '../NonReactWidget/NonReactWidget';
import { buildFileUrl, importPlugin } from '../../services/plugin';
import { components } from '../../utils/constants';
import EmptyState from '../EmptyState/EmptyState';
import { defineMessages, useIntl, type MessageValue } from 'react-intl';
import ErrorState from '../ErrorState';
import { isValidElementType } from 'react-is';
import WidgetDescriptor from '../../models/WidgetDescriptor';
import NonReactWidgetRecord from '../../models/NonReactWidgetRecord';
import { InvalidPluginFileError } from '../../utils/pluginErrors';

export interface WidgetProps extends WidgetDescriptor {
	/** Props applied to all widgets; supersedes widget props. */
	overrideProps?: object;
	/** Props applied to all widgets. Widget props supersede defaultProps. */
	defaultProps?: object;
	/** Heading element for the not-found and plugin-failed fallbacks. Defaults to the EmptyState/ErrorState h3. */
	fallbackTitleComponent?: ElementType;
}

const messages = {
	...defineMessages({
		componentNotFoundSubtitle: {
			id: 'widgetComponent.componentNotFoundSubtitle',
			defaultMessage: "Check ui config & make sure you've installed the plugins that contain the desired components."
		},
		pluginLoadFailedMessageTitle: {
			id: 'widgetComponent.pluginLoadFailedMessageTitle',
			defaultMessage: 'Plugin load failed'
		}
	}),
	...defineMessages<{
		componentNotFoundTitle: { id: MessageValue };
		pluginLoadFailedMessageBody: { id: MessageValue; info: MessageValue };
	}>({
		componentNotFoundTitle: {
			id: 'widgetComponent.componentNotFoundTitle',
			defaultMessage: 'Component {id} not found.'
		},
		pluginLoadFailedMessageBody: {
			id: 'widgetComponent.pluginLoadFailedMessageBody',
			defaultMessage: 'With {info} & component id "{id}".'
		}
	})
};

const cache: Record<string, ComponentType<WidgetProps>> = {};

const Widget = memo<WidgetProps>(function (props) {
	const { id, plugin, configuration, fallbackTitleComponent } = props;
	const { formatMessage } = useIntl();
	// A widget with a plugin descriptor loads the plugin for any id the registry doesn't resolve, including an
	// icon-shaped id that is not in the icon table; a table icon still wins over the plugin. Without a plugin, `get()`
	// is used as is, so an unknown icon id renders the missing-icon fallback. Before the icon table has loaded, the
	// answer for an icon-shaped id is the pending load: wait for it and render again. If the table fails to load, the
	// id counts as not resolved, so the plugin is tried (see ComponentRegistry.resolves).
	const resolves = plugin ? components.resolves(id) : true;
	if (resolves instanceof Promise) {
		return (
			<SuspendUntil promise={resolves}>
				<Widget {...props} />
			</SuspendUntil>
		);
	}
	const record = resolves ? components.get(id) : undefined;
	if (record) {
		if (isValidElementType(record)) {
			const Component = record as ElementType;
			return <Component {...{ ...props.defaultProps, ...configuration, ...props.overrideProps }} />;
		} else {
			return (
				<NonReactWidget
					widget={record as NonReactWidgetRecord}
					configuration={{ ...props.defaultProps, ...configuration, ...props.overrideProps }}
				/>
			);
		}
	} else if (!plugin) {
		return (
			<EmptyState
				title={formatMessage(messages.componentNotFoundTitle, { id })}
				subtitle={formatMessage(messages.componentNotFoundSubtitle)}
				titleComponent={fallbackTitleComponent}
				sxs={{ image: { width: 100 } }}
			/>
		);
	} else {
		let Component;
		let fileUrl: string;
		try {
			fileUrl = buildFileUrl(plugin);
		} catch (error) {
			// A plugin buildFileUrl refuses (a `.` / `..` value, #9656 review L1 on #9672) still needs a cache key, and
			// throwing during render would take down the widget's whole subtree. Its importPlugin rejects with the same
			// InvalidPluginFileError, so the lazy component below renders the usual "Plugin load failed" state.
			if (!(error instanceof InvalidPluginFileError)) throw error;
			fileUrl = `invalid-plugin-file:${JSON.stringify(plugin)}`;
		}
		if (fileUrl in cache) {
			Component = cache[fileUrl];
		} else {
			cache[fileUrl] = Component = lazy<ComponentType<WidgetProps>>(() =>
				importPlugin(plugin).then(
					() => ({
						default: function (props) {
							// The plugin is loaded: render what it registered under the id through Widget. An icon-shaped
							// id that waits on the icon table goes through Widget too, which waits for the table first.
							if (components.resolves(id) !== false) {
								return <Widget {...props} />;
							} else {
								return (
									<EmptyState
										title={formatMessage(messages.componentNotFoundTitle, { id })}
										subtitle={formatMessage(messages.componentNotFoundSubtitle)}
										titleComponent={props.fallbackTitleComponent}
										sxs={{ image: { width: 100 } }}
									/>
								);
							}
						}
					}),
					(error) => {
						console.error(error);
						return {
							default: function ({ id, plugin, fallbackTitleComponent }: WidgetProps) {
								return (
									<ErrorState
										sxs={{ image: { width: 100 } }}
										title={formatMessage(messages.pluginLoadFailedMessageTitle)}
										titleComponent={fallbackTitleComponent}
										message={formatMessage(messages.pluginLoadFailedMessageBody, {
											id,
											info: Object.entries(plugin)
												.map(([key, value]) => `${key} "${value}"`)
												.join(', ')
										})}
									/>
								);
							}
						};
					}
				)
			);
		}
		return <Component {...props} />;
	}
});

export { Widget };

export default Widget;
