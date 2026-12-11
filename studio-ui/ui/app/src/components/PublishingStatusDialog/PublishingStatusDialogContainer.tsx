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

import { useIntl } from 'react-intl';
import DialogHeader from '../DialogHeader';
import DialogBody from '../DialogBody/DialogBody';
import { useState } from 'react';
import Alert from '@mui/material/Alert';
import PublishingStatusDisplay, { publishingStatusMessages } from '../PublishingStatusDisplay';
import { PublishingStatusDialogContainerProps } from './utils';
import useActiveUser from '../../hooks/useActiveUser';
import useActiveSiteId from '../../hooks/useActiveSiteId';
import useSelection from '../../hooks/useSelection';

const permittedRoles = ['developer', 'admin'];

export function PublishingStatusDialogContainer(props: PublishingStatusDialogContainerProps) {
	const { onClose, onRefresh, onStartStop, titleId } = props;
	const activeProjectStatus = useSelection((state) => state.publishing);
	// A caller that passes a status (the Projects page, for a project that is not the active one) must not
	// follow later updates to the active project's status. Callers that pass none (toolbar, Launcher) do.
	const { enabled, published, currentTask, isFetching } = props.enabled === undefined ? activeProjectStatus : props;
	// Polls set isFetching once a second while a task is publishing. Only a refresh this dialog started
	// disables the button, so a poll does not take focus from it. A failed one of those refreshes is announced here.
	const [refreshing, setRefreshing] = useState(false);
	const [refreshError, setRefreshError] = useState(false);
	const failed = activeProjectStatus.failed;
	if (!isFetching && refreshing) {
		setRefreshing(false);
		setRefreshError(failed);
	} else if (!isFetching && refreshError && !failed) {
		// A later poll succeeded, so the error no longer describes the status shown.
		setRefreshError(false);
	}

	const { formatMessage } = useIntl();
	const user = useActiveUser();
	const siteId = useActiveSiteId();
	const userRoles = user?.rolesBySite[siteId];
	const allowedUser = (userRoles && permittedRoles?.some((role) => userRoles.includes(role))) ?? false;

	return (
		<>
			<DialogHeader
				titleId={titleId}
				title={formatMessage(publishingStatusMessages.publishingStatus)}
				onCloseButtonClick={onClose}
				rightActions={[
					onStartStop &&
						allowedUser && {
							icon: enabled
								? { id: '@mui/icons-material/PauseCircleOutlineOutlined' }
								: { id: '@mui/icons-material/PlayCircleOutlineOutlined' },
							onClick: onStartStop,
							tooltip: formatMessage(enabled ? publishingStatusMessages.stop : publishingStatusMessages.start)
						},
					onRefresh && {
						icon: { id: '@mui/icons-material/RefreshRounded' },
						onClick: () => {
							setRefreshError(false);
							setRefreshing(true);
							onRefresh();
						},
						disabled: refreshing,
						tooltip: formatMessage(publishingStatusMessages.refresh)
					}
				].filter(Boolean)}
			/>
			<DialogBody
				sx={{
					minHeight: 145,
					placeContent: 'center'
				}}
			>
				{refreshError && <Alert severity="error">{formatMessage(publishingStatusMessages.refreshFailed)}</Alert>}
				<PublishingStatusDisplay
					enabled={enabled}
					// Same rule as the dashboard widget: a refresh of a known status must not swap in the placeholder.
					isFetching={isFetching && enabled === null}
					published={published}
					currentTask={currentTask}
				/>
			</DialogBody>
		</>
	);
}

export default PublishingStatusDialogContainer;
