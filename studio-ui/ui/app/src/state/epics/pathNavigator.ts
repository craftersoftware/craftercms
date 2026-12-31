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

import { ofType } from 'redux-observable';
import { ignoreElements, map, mergeMap, switchMap, tap, throttleTime, withLatestFrom } from 'rxjs/operators';
import { catchAjaxError } from '../../utils/ajax';
import {
  checkPathExistence,
  fetchChildrenByPath,
  fetchChildrenByPaths,
  fetchItemsByPath,
  fetchItemWithChildrenByPath
} from '../../services/content';
import { getIndividualPaths, getParentPath, getRootPath, withIndex, withoutIndex } from '../../utils/path';
import { forkJoin, NEVER, Observable } from 'rxjs';
import {
  pathNavigatorBackgroundRefresh,
  pathNavigatorBulkFetchPathComplete,
  pathNavigatorBulkFetchPathFailed,
  pathNavigatorBulkRefresh,
  pathNavigatorChangeLimit,
  pathNavigatorChangePage,
  pathNavigatorConditionallySetPath,
  pathNavigatorConditionallySetPathComplete,
  pathNavigatorConditionallySetPathFailed,
  pathNavigatorFetchParentItems,
  pathNavigatorFetchParentItemsComplete,
  pathNavigatorFetchPath,
  pathNavigatorFetchPathComplete,
  pathNavigatorFetchPathFailed,
  pathNavigatorInit,
  pathNavigatorRefresh,
  pathNavigatorSetCollapsed,
  pathNavigatorSetCurrentPath,
  pathNavigatorSetKeyword,
  PathNavInitPayload,
  pathNavRootPathMissing
} from '../actions/pathNavigator';
import { setStoredPathNavigator } from '../../utils/state';
import { CrafterCMSEpic } from '../store';
import { showErrorDialog } from '../reducers/dialogs/error';
import { AjaxError } from 'rxjs/ajax';
import StandardAction from '../../models/StandardAction';
import {
  DeleteContentEventPayload,
  DeleteContentEventsPayload,
  MoveContentEventPayload
} from '../../models/SocketEvent';
import {
  contentEvent,
  deleteContentEvent,
  deleteContentEvents,
  moveContentEvent,
  pluginInstalled,
  publishEvent,
  workflowEvent
} from '../actions/system';

export default [
  // region pathNavigatorInit
  (action$: Observable<StandardAction<PathNavInitPayload>>, state$) =>
    action$.pipe(
      ofType(pathNavigatorInit.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            payload: { id, excludes, rootPath, limit, sortStrategy, order }
          },
          state
        ]) =>
          checkPathExistence(state.sites.active, rootPath).pipe(
            map((exists) =>
              exists
                ? pathNavigatorFetchParentItems({
                    id,
                    path: state.pathNavigator[id].currentPath,
                    offset: state.pathNavigator[id].offset,
                    keyword: state.pathNavigator[id].keyword,
                    excludes,
                    limit,
                    sortStrategy,
                    order
                  })
                : pathNavRootPathMissing({ id })
            )
          )
      )
    ),
  // endregion
  // region pathNavigatorRefresh
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorRefresh.type, pathNavigatorBackgroundRefresh.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            type,
            payload: { id }
          },
          state
        ]) =>
          fetchItemWithChildrenByPath(state.sites.active, state.pathNavigator[id].currentPath, {
            keyword: state.pathNavigator[id].keyword,
            limit: state.pathNavigator[id].limit,
            offset: state.pathNavigator[id].offset,
            excludes: state.pathNavigator[id].excludes,
            sortStrategy: state.pathNavigator[id].sortStrategy,
            order: state.pathNavigator[id].order
          }).pipe(
            map(({ item, children }) =>
              pathNavigatorFetchPathComplete({
                id,
                path: state.pathNavigator[id].currentPath,
                parent: item,
                children
              })
            ),
            catchAjaxError((error: AjaxError) => {
              if (
                error.status === 404 &&
                state.pathNavigator[id].rootPath !== state.pathNavigator[id].currentPath &&
                // The navigator may have moved on while this refresh was in flight. Sending it to the root
                // over a path it already left would discard the user's navigation.
                state$.value.pathNavigator[id]?.currentPath === state.pathNavigator[id].currentPath
              ) {
                return pathNavigatorConditionallySetPath({ id, path: state.pathNavigator[id].rootPath });
              } else {
                return pathNavigatorFetchPathFailed({ error, id, path: state.pathNavigator[id].currentPath });
              }
            })
          )
      )
    ),
  // endregion
  // region pathNavigatorBulkRefresh
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorBulkRefresh.type),
      withLatestFrom(state$),
      mergeMap(([{ payload }, state]) => {
        const { requests } = payload;
        let paths = [];
        let optionsByPath = {};
        // The path each navigator is being refreshed for, so that results can be discarded if it navigates away
        // before they arrive.
        const pathById = {};

        requests.forEach(({ id }) => {
          const chunk = state.pathNavigator[id];
          const { currentPath, keyword, limit, offset, excludes, sortStrategy, order } = chunk;
          pathById[id] = currentPath;
          paths.push(currentPath);
          optionsByPath[currentPath] = {
            keyword,
            limit,
            offset,
            excludes,
            sortStrategy,
            order
          };
        });

        return requests.length
          ? forkJoin([
              fetchItemsByPath(state.sites.active, paths, { castAsDetailedItem: true }),
              fetchChildrenByPaths(state.sites.active, optionsByPath)
            ]).pipe(
              map(([items, children]) =>
                pathNavigatorBulkFetchPathComplete({
                  paths: requests.map(({ id }) => ({
                    id,
                    path: pathById[id],
                    parent: items.find((item) => item.path.startsWith(withoutIndex(pathById[id]))),
                    children: children[pathById[id]]
                  }))
                })
              ),
              catchAjaxError((error) =>
                pathNavigatorBulkFetchPathFailed({
                  requests: requests.map(({ id }) => ({ id, path: pathById[id] })),
                  error
                })
              )
            )
          : NEVER;
      })
    ),
  // endregion
  // region pathNavigatorFetchPath
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorFetchPath.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            type,
            payload: { id, path, keyword }
          },
          state
        ]) =>
          fetchItemWithChildrenByPath(state.sites.active, path, {
            excludes: state.pathNavigator[id].excludes,
            limit: state.pathNavigator[id].limit,
            sortStrategy: state.pathNavigator[id].sortStrategy,
            order: state.pathNavigator[id].order,
            ...(keyword && { keyword })
          }).pipe(
            map(({ item, children }) => pathNavigatorFetchPathComplete({ id, path, parent: item, children })),
            catchAjaxError(
              (error) => pathNavigatorFetchPathFailed({ id, path, error }),
              (error) => showErrorDialog({ error: error.response ?? error })
            )
          )
      )
    ),
  // endregion
  // region pathNavigatorConditionallySetPath
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorConditionallySetPath.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            payload: { id, path, keyword }
          },
          state
        ]) => {
          // Path when the probe started. Results are validated against this so a later committed
          // navigation (e.g. fetchPath) can discard stale complete/failed actions.
          const pathAtStart = state.pathNavigator[id].currentPath;
          return fetchItemWithChildrenByPath(state.sites.active, path, {
            excludes: state.pathNavigator[id].excludes,
            limit: state.pathNavigator[id].limit,
            sortStrategy: state.pathNavigator[id].sortStrategy,
            order: state.pathNavigator[id].order,
            ...(keyword && { keyword })
          }).pipe(
            map(({ item, children }) =>
              pathNavigatorConditionallySetPathComplete({ id, path: pathAtStart, parent: item, children })
            ),
            catchAjaxError(
              (error) => pathNavigatorConditionallySetPathFailed({ id, path: pathAtStart, error }),
              (error) => showErrorDialog({ error: error.response ?? error })
            )
          );
        }
      )
    ),
  // endregion
  // region pathNavigatorSetCurrentPath
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorSetCurrentPath.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            payload: { id, path }
          },
          state
        ]) =>
          fetchItemWithChildrenByPath(state.sites.active, path, {
            sortStrategy: state.pathNavigator[id].sortStrategy,
            order: state.pathNavigator[id].order
          }).pipe(
            map(({ item, children }) => pathNavigatorFetchPathComplete({ id, path, parent: item, children })),
            catchAjaxError((error) => pathNavigatorFetchPathFailed({ error, id, path }))
          )
      )
    ),
  // endregion
  // region pathNavigatorSetKeyword
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorSetKeyword.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            type,
            payload: { id, keyword }
          },
          state
        ]) =>
          fetchChildrenByPath(state.sites.active, state.pathNavigator[id].currentPath, {
            keyword,
            limit: state.pathNavigator[id].limit,
            sortStrategy: state.pathNavigator[id].sortStrategy,
            order: state.pathNavigator[id].order,
            excludes: state.pathNavigator[id].excludes
          }).pipe(
            map((children) =>
              pathNavigatorFetchPathComplete({
                id,
                path: state.pathNavigator[id].currentPath,
                parent: state.content.itemsByPath[state.pathNavigator[id].currentPath],
                children
              })
            ),
            catchAjaxError((error) =>
              pathNavigatorFetchPathFailed({ error, id, path: state.pathNavigator[id].currentPath })
            )
          )
      )
    ),
  // endregion
  // region pathNavigatorChangePage
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorChangePage.type, pathNavigatorChangeLimit.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            type,
            payload: { id, offset }
          },
          state
        ]) =>
          fetchChildrenByPath(state.sites.active, state.pathNavigator[id].currentPath, {
            limit: state.pathNavigator[id].limit,
            sortStrategy: state.pathNavigator[id].sortStrategy,
            order: state.pathNavigator[id].order,
            excludes: state.pathNavigator[id].excludes,
            ...(Boolean(state.pathNavigator[id].keyword) && { keyword: state.pathNavigator[id].keyword }),
            offset
          }).pipe(
            map((children) =>
              pathNavigatorFetchPathComplete({ id, path: state.pathNavigator[id].currentPath, children })
            ),
            catchAjaxError((error) =>
              pathNavigatorFetchPathFailed({ error, id, path: state.pathNavigator[id].currentPath })
            )
          )
      )
    ),
  // endregion
  // region pathNavigatorFetchParentItems
  (action$, state$) =>
    action$.pipe(
      ofType(pathNavigatorFetchParentItems.type),
      withLatestFrom(state$),
      mergeMap(
        ([
          {
            type,
            payload: { id, path, excludes, limit, offset, keyword, sortStrategy, order }
          },
          state
        ]) => {
          const site = state.sites.active;
          const parentsPath = getIndividualPaths(path, state.pathNavigator[id].rootPath);
          if (parentsPath.length > 1) {
            return forkJoin([
              fetchItemsByPath(site, parentsPath, { castAsDetailedItem: true }),
              fetchChildrenByPath(site, path, {
                excludes,
                limit,
                offset,
                keyword,
                sortStrategy,
                order
              })
            ]).pipe(
              map(([items, children]) => pathNavigatorFetchParentItemsComplete({ id, path, items, children })),
              catchAjaxError((error: AjaxError) => {
                if (error.status === 404 && state$.value.pathNavigator[id]?.currentPath === path) {
                  return pathNavigatorConditionallySetPath({ id, path: getRootPath(path) });
                }
                return pathNavigatorFetchPathFailed({ error, id, path });
              })
            );
          } else {
            return fetchItemWithChildrenByPath(site, path, {
              excludes,
              limit,
              offset,
              keyword,
              sortStrategy: state.pathNavigator[id].sortStrategy,
              order: state.pathNavigator[id].order
            }).pipe(
              map(({ item, children }) => pathNavigatorFetchPathComplete({ id, path, parent: item, children })),
              catchAjaxError((error) => pathNavigatorFetchPathFailed({ error, id, path }))
            );
          }
        }
      )
    ),
  // endregion
  // region pathNavigatorFetchPathComplete, pathNavigatorConditionallySetPathComplete, pathNavigatorSetCollapsed
  (action$, state$) =>
    action$.pipe(
      ofType(
        pathNavigatorFetchPathComplete.type,
        pathNavigatorConditionallySetPathComplete.type,
        pathNavigatorSetCollapsed.type,
        pathNavigatorChangeLimit.type
      ),
      withLatestFrom(state$),
      tap(
        ([
          {
            type,
            payload: { id, parent }
          },
          state
        ]) => {
          if (
            // The navigator may have been removed (e.g. site change, ui config reload) while the request was in flight.
            state.pathNavigator[id] &&
            (type !== pathNavigatorConditionallySetPathComplete.type || parent?.childrenCount > 0)
          ) {
            const uuid = state.sites.byId[state.sites.active].uuid;
            setStoredPathNavigator(uuid, state.user.username, id, {
              currentPath: state.pathNavigator[id].currentPath,
              collapsed: state.pathNavigator[id].collapsed,
              keyword: state.pathNavigator[id].keyword,
              offset: state.pathNavigator[id].offset,
              limit: state.pathNavigator[id].limit
            });
          }
        }
      ),
      ignoreElements()
    ),
  // endregion
  // region contentEvent
  (action$, state$) =>
    action$.pipe(
      ofType(contentEvent.type),
      withLatestFrom(state$),
      mergeMap(([action, state]) => {
        // Cases:
        // a. Item is the current path in the navigator: refresh navigator
        // b. Item is a direct child of the current path: refresh navigator
        // b. Item is a direct child of the current path: refresh navigator
        // c. Item is a child of an item on the current path: refresh item's child count
        const {
          payload: { targetPath }
        } = action;
        const parentPathOfTargetPath = getParentPath(targetPath);
        const parentOfTargetWithIndex = withIndex(parentPathOfTargetPath);
        const refreshRequests = [];
        Object.values(state.pathNavigator).forEach((navigator) => {
          if (
            // Case (a)
            navigator.currentPath === targetPath ||
            // Case (b)
            navigator.currentPath === parentPathOfTargetPath ||
            navigator.currentPath === parentOfTargetWithIndex
          ) {
            refreshRequests.push({ id: navigator.id, backgroundRefresh: true });
          } /* else if (
            // Case (c) - Content epics load any item that's on the state already
            navigator.currentPath === getParentPath(parentPathOfTargetPath)
          ) {
            actions.push(fetchSandboxItem({ path: parentPathOfTargetPath }));
          } */
        });
        return refreshRequests.length ? [pathNavigatorBulkRefresh({ requests: refreshRequests })] : NEVER;
      })
    ),
  // endregion
  // region deleteContentEvent, deleteContentEvents
  (action$: Observable<StandardAction<DeleteContentEventPayload | DeleteContentEventsPayload>>, state$) =>
    action$.pipe(
      ofType(deleteContentEvent.type, deleteContentEvents.type),
      withLatestFrom(state$),
      mergeMap(([action, state]) => {
        const targetPaths =
          deleteContentEvents.type === action.type
            ? (action.payload as DeleteContentEventsPayload).targetPaths
            : [(action.payload as DeleteContentEventPayload).targetPath];
        const actions = [];
        const navigators = Object.values(state.pathNavigator);
        targetPaths.forEach((targetPath) => {
          navigators.forEach((navigator) => {
            if (!navigator.isRootPathMissing && navigator.currentPath.startsWith(targetPath)) {
              actions.push(pathNavigatorSetCurrentPath({ id: navigator.id, path: navigator.rootPath }));
            }
          });
        });
        return actions;
      })
    ),
  // endregion
  // region moveContentEvent
  (action$: Observable<StandardAction<MoveContentEventPayload>>, state$) =>
    action$.pipe(
      ofType(moveContentEvent.type),
      withLatestFrom(state$),
      mergeMap(([action, state]) => {
        const actions = [];
        const {
          payload: { targetPath, sourcePath }
        } = action;
        const parentOfTargetPath = getParentPath(targetPath);
        const parentOfSourcePath = getParentPath(sourcePath);
        const refreshRequests = [];
        // const idsToBgRefresh = [];
        Object.values(state.pathNavigator).forEach((navigator) => {
          if (navigator.isRootPathMissing && targetPath === navigator.rootPath) {
            refreshRequests.push({ id: navigator.id });
          } else if (!navigator.isRootPathMissing && navigator.currentPath.startsWith(sourcePath)) {
            actions.push(pathNavigatorSetCurrentPath({ id: navigator.id, path: navigator.rootPath }));
          } else if (
            withoutIndex(navigator.currentPath) === parentOfTargetPath ||
            withoutIndex(navigator.currentPath) === parentOfSourcePath
          ) {
            refreshRequests.push({ id: navigator.id, backgroundRefresh: true });
          }
        });
        refreshRequests.length && actions.push(pathNavigatorBulkRefresh({ requests: refreshRequests }));
        return actions.length ? actions : NEVER;
      })
    ),
  // endregion
  // region pluginInstalled
  (action$, state$) =>
    action$.pipe(
      ofType(pluginInstalled.type),
      throttleTime(500),
      withLatestFrom(state$),
      switchMap(([, state]) => {
        const requests = [];
        Object.values(state.pathNavigator).forEach((tree) => {
          if (['/templates', '/scripts', '/static-assets'].includes(getRootPath(tree.rootPath))) {
            requests.push({ id: tree.id, backgroundRefresh: true });
          }
        });
        return requests.length ? [pathNavigatorBulkRefresh({ requests })] : NEVER;
      })
    ),
  // endregion
  // region publishEvent, workflowEvent
  (action$, state$) =>
    action$.pipe(
      ofType(publishEvent.type, workflowEvent.type),
      throttleTime(500),
      withLatestFrom(state$),
      switchMap(([, state]) => {
        const requests = Object.keys(state.pathNavigator).map((id) => ({ id, backgroundRefresh: true }));
        return requests.length ? [pathNavigatorBulkRefresh({ requests })] : NEVER;
      })
    )
  // endregion
] as CrafterCMSEpic[];
