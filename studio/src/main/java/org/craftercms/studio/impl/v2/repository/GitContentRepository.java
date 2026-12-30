/*
 * Copyright (C) 2007-2024 Crafter Software Corporation. All Rights Reserved.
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

package org.craftercms.studio.impl.v2.repository;

import java.io.File;
import java.io.FileFilter;
import java.io.IOException;
import static java.lang.String.format;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.time.Instant;
import static java.time.ZoneOffset.UTC;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import static java.util.stream.Collectors.toSet;
import java.util.stream.Stream;

import org.apache.commons.collections4.CollectionUtils;
import static org.apache.commons.collections4.CollectionUtils.union;
import org.apache.commons.io.FileUtils;
import org.apache.commons.io.filefilter.NotFileFilter;
import org.apache.commons.io.filefilter.PrefixFileFilter;
import org.apache.commons.lang3.ArrayUtils;
import org.apache.commons.lang3.StringUtils;
import static org.apache.commons.lang3.StringUtils.EMPTY;
import static org.apache.commons.lang3.StringUtils.defaultIfEmpty;
import static org.apache.commons.lang3.StringUtils.isEmpty;
import static org.apache.commons.lang3.StringUtils.prependIfMissing;
import org.craftercms.commons.crypto.CryptoException;
import org.craftercms.commons.crypto.TextEncryptor;
import org.craftercms.commons.lang.RegexUtils;
import org.craftercms.core.service.ContentStoreService;
import org.craftercms.core.service.Item;
import org.craftercms.studio.api.v1.constant.GitRepositories;
import static org.craftercms.studio.api.v1.constant.GitRepositories.GLOBAL;
import static org.craftercms.studio.api.v1.constant.GitRepositories.PUBLISHED;
import static org.craftercms.studio.api.v1.constant.GitRepositories.SANDBOX;
import static org.craftercms.studio.api.v1.constant.StudioConstants.FILE_SEPARATOR;
import static org.craftercms.studio.api.v1.constant.StudioConstants.INDEX_FILE;
import static org.craftercms.studio.api.v1.constant.StudioConstants.IN_PROGRESS_BRANCH_NAME_SUFFIX;
import org.craftercms.studio.api.v1.dal.PublishRequest;
import org.craftercms.studio.api.v1.dal.SiteFeed;
import org.craftercms.studio.api.v1.exception.ContentNotFoundException;
import org.craftercms.studio.api.v1.exception.ServiceLayerException;
import org.craftercms.studio.api.v1.exception.SiteNotFoundException;
import org.craftercms.studio.api.v1.exception.repository.InvalidRemoteRepositoryCredentialsException;
import org.craftercms.studio.api.v1.exception.repository.InvalidRemoteRepositoryException;
import org.craftercms.studio.api.v1.exception.repository.RemoteRepositoryNotFoundException;
import org.craftercms.studio.api.v1.exception.security.UserNotFoundException;
import org.craftercms.studio.api.v1.service.GeneralLockService;
import org.craftercms.studio.api.v1.service.configuration.ServicesConfig;
import org.craftercms.studio.api.v1.service.deployment.DeploymentException;
import org.craftercms.studio.api.v1.service.site.SiteService;
import org.craftercms.studio.api.v1.to.DeploymentItemTO;
import org.craftercms.studio.api.v2.annotation.LogExecutionTime;
import org.craftercms.studio.api.v2.core.ContextManager;
import org.craftercms.studio.api.v2.dal.PublishRequestDAO;
import org.craftercms.studio.api.v2.dal.PublishingHistoryItem;
import org.craftercms.studio.api.v2.dal.RemoteRepositoryDAO;
import org.craftercms.studio.api.v2.dal.RepoOperation;
import static org.craftercms.studio.api.v2.dal.RepoOperation.Action.COPY;
import static org.craftercms.studio.api.v2.dal.RepoOperation.Action.CREATE;
import static org.craftercms.studio.api.v2.dal.RepoOperation.Action.DELETE;
import static org.craftercms.studio.api.v2.dal.RepoOperation.Action.MOVE;
import static org.craftercms.studio.api.v2.dal.RepoOperation.Action.UPDATE;
import org.craftercms.studio.api.v2.dal.RetryingDatabaseOperationFacade;
import org.craftercms.studio.api.v2.dal.StudioDBScriptRunnerFactory;
import org.craftercms.studio.api.v2.dal.User;
import org.craftercms.studio.api.v2.exception.PublishedRepositoryNotFoundException;
import org.craftercms.studio.api.v2.exception.git.NoChangesForPathException;
import org.craftercms.studio.api.v2.repository.ContentRepository;
import org.craftercms.studio.api.v2.repository.RepositoryChanges;
import org.craftercms.studio.api.v2.repository.RetryingRepositoryOperationFacade;
import org.craftercms.studio.api.v2.service.item.internal.ItemServiceInternal;
import org.craftercms.studio.api.v2.service.publish.internal.PublishingProgressServiceInternal;
import org.craftercms.studio.api.v2.service.security.internal.UserServiceInternal;
import org.craftercms.studio.api.v2.utils.GitRepositoryHelper;
import org.craftercms.studio.api.v2.utils.StudioConfiguration;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.CONFIGURATION_PUBLISHING_BLACKLIST_REGEX;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.REPO_COMMIT_MESSAGE_POSTSCRIPT;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.REPO_COMMIT_MESSAGE_PROLOGUE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.REPO_INITIAL_COMMIT_COMMIT_MESSAGE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.REPO_INITIAL_PUBLISH_COMMIT_MESSAGE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.REPO_PUBLISHED_COMMIT_MESSAGE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.REPO_PUBLISH_ALL_COMMIT_MESSAGE;
import static org.craftercms.studio.api.v2.utils.StudioConfiguration.REPO_SANDBOX_BRANCH;
import static org.craftercms.studio.impl.v1.repository.git.GitContentRepositoryConstants.EMPTY_FILE;
import static org.craftercms.studio.impl.v1.repository.git.GitContentRepositoryConstants.GIT_REPO_USER_USERNAME;
import static org.craftercms.studio.impl.v1.repository.git.GitContentRepositoryConstants.GIT_ROOT;
import static org.craftercms.studio.impl.v1.repository.git.GitContentRepositoryConstants.IGNORE_FILES;
import org.craftercms.studio.impl.v2.utils.DateUtils;
import org.craftercms.studio.model.history.ItemVersion;
import org.craftercms.studio.model.rest.content.DetailedItem;
import org.eclipse.jgit.api.AddCommand;
import org.eclipse.jgit.api.CheckoutCommand;
import org.eclipse.jgit.api.CommitCommand;
import static org.eclipse.jgit.api.CreateBranchCommand.SetupUpstreamMode.TRACK;
import org.eclipse.jgit.api.DeleteBranchCommand;
import org.eclipse.jgit.api.DiffCommand;
import org.eclipse.jgit.api.FetchCommand;
import org.eclipse.jgit.api.Git;
import org.eclipse.jgit.api.ListBranchCommand;
import org.eclipse.jgit.api.LogCommand;
import org.eclipse.jgit.api.MergeCommand;
import org.eclipse.jgit.api.PullCommand;
import org.eclipse.jgit.api.RemoteRemoveCommand;
import org.eclipse.jgit.api.ResetCommand;
import static org.eclipse.jgit.api.ResetCommand.ResetType.HARD;
import org.eclipse.jgit.api.RmCommand;
import org.eclipse.jgit.api.Status;
import org.eclipse.jgit.api.TagCommand;
import org.eclipse.jgit.api.errors.EmptyCommitException;
import org.eclipse.jgit.api.errors.GitAPIException;
import org.eclipse.jgit.api.errors.RefNotFoundException;
import org.eclipse.jgit.diff.DiffConfig;
import org.eclipse.jgit.diff.DiffEntry;
import org.eclipse.jgit.errors.StopWalkException;
import org.eclipse.jgit.lib.Constants;
import static org.eclipse.jgit.lib.Constants.DEFAULT_REMOTE_NAME;
import static org.eclipse.jgit.lib.Constants.DOT_GIT;
import static org.eclipse.jgit.lib.Constants.HEAD;
import static org.eclipse.jgit.lib.Constants.MASTER;
import static org.eclipse.jgit.lib.Constants.OBJ_BLOB;
import static org.eclipse.jgit.lib.Constants.OBJ_TREE;
import static org.eclipse.jgit.lib.Constants.R_HEADS;
import org.eclipse.jgit.lib.ObjectId;
import org.eclipse.jgit.lib.ObjectLoader;
import org.eclipse.jgit.lib.ObjectReader;
import org.eclipse.jgit.lib.PersonIdent;
import org.eclipse.jgit.lib.Ref;
import org.eclipse.jgit.lib.Repository;
import static org.eclipse.jgit.merge.MergeStrategy.THEIRS;
import org.eclipse.jgit.revwalk.FollowFilter;
import org.eclipse.jgit.revwalk.RevCommit;
import org.eclipse.jgit.revwalk.RevSort;
import static org.eclipse.jgit.revwalk.RevSort.REVERSE;
import static org.eclipse.jgit.revwalk.RevSort.TOPO_KEEP_BRANCH_TOGETHER;
import org.eclipse.jgit.revwalk.RevTree;
import org.eclipse.jgit.revwalk.RevWalk;
import org.eclipse.jgit.revwalk.filter.AndRevFilter;
import org.eclipse.jgit.revwalk.filter.AuthorRevFilter;
import org.eclipse.jgit.revwalk.filter.CommitTimeRevFilter;
import org.eclipse.jgit.revwalk.filter.MessageRevFilter;
import org.eclipse.jgit.revwalk.filter.NotRevFilter;
import org.eclipse.jgit.revwalk.filter.RevFilter;
import org.eclipse.jgit.treewalk.CanonicalTreeParser;
import org.eclipse.jgit.treewalk.TreeWalk;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.Resource;
import org.springframework.util.function.ThrowingConsumer;

public class GitContentRepository implements ContentRepository {

    private static final Logger logger = LoggerFactory.getLogger(GitContentRepository.class);

    private GitRepositoryHelper helper;
    private StudioConfiguration studioConfiguration;
    private UserServiceInternal userServiceInternal;
    private RemoteRepositoryDAO remoteRepositoryDAO;
    private TextEncryptor encryptor;
    private ContextManager contextManager;
    private ContentStoreService contentStoreService;
    private GeneralLockService generalLockService;
    private SiteService siteService;
    private PublishRequestDAO publishRequestDao;
    private ItemServiceInternal itemServiceInternal;
    private RetryingRepositoryOperationFacade retryingRepositoryOperationFacade;
    private RetryingDatabaseOperationFacade retryingDatabaseOperationFacade;
    private PublishingProgressServiceInternal publishingProgressServiceInternal;

    private ServicesConfig servicesConfig;

    protected StudioDBScriptRunnerFactory scriptRunnerFactory;

    @Override
    public List<String> getSubtreeItems(String site, String path, GitRepositories repoType, String branch) {
        final List<String> retItems = new ArrayList<>();
        String rootPath;
        if (path.endsWith(FILE_SEPARATOR + INDEX_FILE)) {
            int lastIdx = path.lastIndexOf(FILE_SEPARATOR + INDEX_FILE);
            rootPath = path.substring(0, lastIdx);
        } else {
            rootPath = path;
        }
        try {
            Repository repo = helper.getRepository(site, isEmpty(site) ? GLOBAL : repoType);

            RevTree tree = helper.getTreeForCommit(repo, branch);
            try (TreeWalk tw = TreeWalk.forPath(repo, helper.getGitPath(rootPath), tree)) {

                if (tw != null) {
                    // Loop for all children and gather path of item excluding the item, file/folder name, and
                    // whether it's a folder
                    ObjectLoader loader = repo.open(tw.getObjectId(0));
                    if (loader.getType() == OBJ_TREE) {
                        tw.enterSubtree();
                        tw.setRecursive(true);
                        while (tw.next()) {
                            String name = tw.getNameString();
                            String childPath = FILE_SEPARATOR +  tw.getPathString();

                            if (!ArrayUtils.contains(IGNORE_FILES, name) && !childPath.equals(path)) {
                                retItems.add(childPath);
                            }

                        }
                        tw.close();
                    } else {
                        logger.debug("Item at site '{}' path '{}' does not have children", site, path);
                    }
                } else {
                    String gitPath = helper.getGitPath(rootPath);
                    if (isEmpty(gitPath) || gitPath.equals(".")) {
                        try (TreeWalk treeWalk = new TreeWalk(repo)) {
                            treeWalk.addTree(tree);
                            treeWalk.setRecursive(true);
                            while (treeWalk.next()) {
                                String name = treeWalk.getNameString();
                                String childPath = FILE_SEPARATOR + treeWalk.getPathString();

                                if (!ArrayUtils.contains(IGNORE_FILES, name) && !childPath.equals(path)) {
                                    retItems.add(childPath);
                                }
                            }

                        }
                    }
                }
            }
        } catch (IOException e) {
            logger.error("Failed to get children at site '{}' path '{}'", site, path, e);
        }
        return retItems;
    }

    @Override
    public List<RepoOperation> getOperationsFromDelta(String site, String commitIdFrom, String commitIdTo) {
        List<RepoOperation> operations = new ArrayList<>();
        Repository repository = helper.getRepository(site, isEmpty(site) ? GLOBAL : SANDBOX);
        if (repository != null) {
            try {
                // Get the sandbox repo, and then get a reference to the commitId we received and another for head
                boolean fromEmptyRepo = isEmpty(commitIdFrom);
                String firstCommitId = getRepoFirstCommitId(site);
                if (fromEmptyRepo) {
                    commitIdFrom = firstCommitId;
                }
                Repository repo = helper.getRepository(site, SANDBOX);
                ObjectId objCommitIdFrom = repo.resolve(commitIdFrom);
                ObjectId objCommitIdTo = repo.resolve(commitIdTo);

                if (Objects.nonNull(objCommitIdFrom) && Objects.nonNull(objCommitIdTo)) {
                    ObjectId objFirstCommitId = repo.resolve(firstCommitId);

                    try (Git git = new Git(repo)) {

                        if (fromEmptyRepo) {
                            try (RevWalk walk = new RevWalk(repo)) {
                                RevCommit firstCommit = walk.parseCommit(objFirstCommitId);
                                try (ObjectReader reader = repo.newObjectReader()) {
                                    CanonicalTreeParser firstCommitTreeParser = new CanonicalTreeParser();
                                    firstCommitTreeParser.reset();//reset(reader, firstCommitTree.getId());
                                    // Diff the two commit Ids
                                    long startDiffMark1 = logger.isDebugEnabled() ?
                                            System.currentTimeMillis() : 0;
                                    DiffCommand diffCommand = git.diff()
                                            .setOldTree(firstCommitTreeParser)
                                            .setNewTree(null);
                                    List<DiffEntry> diffEntries = retryingRepositoryOperationFacade.call(diffCommand);

                                    if (logger.isDebugEnabled()) {
                                        logger.debug("Git diff from '{}' to null finished in '{}' seconds",
                                                objFirstCommitId.getName(),
                                                ((System.currentTimeMillis() - startDiffMark1) / 1000));
                                        logger.debug("Number of diff entries '{}'", diffEntries.size());
                                    }

                                    // Now that we have a diff, let's itemize the file changes, pack them into a TO
                                    // and add them to the list of RepoOperations to return to the caller
                                    // also include date/time of commit by taking number of seconds and multiply by 1000 and
                                    // convert to java date before sending over
                                    operations.addAll(processDiffEntry(git, diffEntries, firstCommit.getId()));
                                }
                            }
                        }

                        // If the commitIdFrom is the same as commitIdTo, there is nothing to calculate, otherwise,
                        // let's do it
                        if (!objCommitIdFrom.equals(objCommitIdTo)) {
                            // Compare HEAD with commitId we're given
                            // Get list of commits between commitId and HEAD in chronological order

                            RevTree fromTree = helper.getTreeForCommit(repo, objCommitIdFrom.getName());
                            RevTree toTree = helper.getTreeForCommit(repo, objCommitIdTo.getName());
                            if (fromTree != null && toTree != null) {
                                try (ObjectReader reader = repo.newObjectReader()) {
                                    CanonicalTreeParser fromCommitTreeParser = new CanonicalTreeParser();
                                    CanonicalTreeParser toCommitTreeParser = new CanonicalTreeParser();
                                    fromCommitTreeParser.reset(reader, fromTree.getId());
                                    toCommitTreeParser.reset(reader, toTree.getId());

                                    // Diff the two commit Ids
                                    long startDiffMark2 = logger.isDebugEnabled() ?
                                            System.currentTimeMillis() : 0;
                                    DiffCommand diffCommand = git.diff()
                                            .setOldTree(fromCommitTreeParser)
                                            .setNewTree(toCommitTreeParser);
                                    List<DiffEntry> diffEntries = retryingRepositoryOperationFacade.call(diffCommand);

                                    if (logger.isDebugEnabled()) {
                                        logger.debug("Git diff from '{}' to '{}' finished in '{}' seconds",
                                                objCommitIdFrom.getName(),
                                                objCommitIdTo.getName(),
                                                ((System.currentTimeMillis() - startDiffMark2) / 1000));
                                        logger.debug("Number of diff entries '{}'", diffEntries.size());
                                    }

                                    if (CollectionUtils.isEmpty(diffEntries)) {
                                        ObjectId objCommitIdPrevious = repo.resolve(commitIdTo + "~");
                                        if (Objects.nonNull(objCommitIdPrevious)) {
                                            RevTree previousTree = helper.getTreeForCommit(repo,
                                                    objCommitIdPrevious.getName());
                                            CanonicalTreeParser previousCommitTreeParser = new CanonicalTreeParser();
                                            previousCommitTreeParser.reset(reader, previousTree.getId());
                                            toCommitTreeParser.reset(reader, toTree.getId());
                                            diffCommand = git.diff()
                                                    .setOldTree(previousCommitTreeParser)
                                                    .setNewTree(toCommitTreeParser);
                                            diffEntries = retryingRepositoryOperationFacade.call(diffCommand);
                                            if (logger.isDebugEnabled()) {
                                                logger.debug("Git diff from '{}' to '{}' finished in '{}' seconds",
                                                        objCommitIdPrevious.getName(),
                                                        objCommitIdTo.getName(),
                                                        ((System.currentTimeMillis() - startDiffMark2) / 1000));
                                                logger.debug("Number of diff entries '{}'", diffEntries.size());
                                            }
                                        }
                                    }

                                    if (logger.isDebugEnabled()) {
                                        logger.debug("Git diff from '{}' to '{}' finished in '{}' seconds",
                                                objCommitIdFrom.getName(),
                                                objCommitIdTo.getName(),
                                                ((System.currentTimeMillis() - startDiffMark2) / 1000));
                                        logger.debug("Number of diff entries '{}'", diffEntries.size());
                                    }

                                    // Now that we have a diff, let's itemize the file changes, pack them into a TO
                                    // and add them to the list of RepoOperations to return to the caller
                                    // also include date/time of commit by taking number of seconds and multiply by 1000 and
                                    // convert to java date before sending over
                                    operations.addAll(
                                            processDiffEntry(git, diffEntries, objCommitIdTo));
                                }
                            }


                        }
                    }
                }
            } catch (IOException | GitAPIException e) {
                logger.error("Failed to get operations in site '{}' from commit ID '{}' to commit ID '{}'",
                        site, commitIdFrom, commitIdTo, e);
            }
        }

        return operations;
    }

    @Override
    public String getRepoFirstCommitId(final String site) {
        String toReturn = EMPTY;
        String gitLockKey = helper.getSandboxRepoLockKey(site, true);
        Repository repository = helper.getRepository(site, isEmpty(site) ? GLOBAL : SANDBOX);
        if (repository != null) {
            generalLockService.lock(gitLockKey);
            try (RevWalk rw = new RevWalk(repository)) {
                ObjectId head = repository.resolve(HEAD);
                if (head != null) {
                    RevCommit root = rw.parseCommit(head);
                    rw.sort(REVERSE);
                    rw.markStart(root);
                    ObjectId first = rw.next();
                    toReturn = first.getName();
                    logger.debug("getRepoFirstCommitId in site '{}', the first commit ID is '{}'",
                            site, toReturn);
                }
            } catch (IOException e) {
                logger.error("Failed to get the first commit ID in site '{}'", site, e);
            } finally {
                generalLockService.unlock(gitLockKey);
            }
        }

        return toReturn;
    }

    private List<RepoOperation> processDiffEntry(Git git, List<DiffEntry> diffEntries, ObjectId commitId)
            throws GitAPIException, IOException {
        int size = diffEntries.size();
        logger.debug("Process '{}' diff entries", size);
        long startMark = logger.isDebugEnabled() ? System.currentTimeMillis() : 0;
        List<RepoOperation> toReturn = new ArrayList<>();

        for (DiffEntry diffEntry : diffEntries) {
            // Update the paths to have a preceding separator
            String pathNew = FILE_SEPARATOR + diffEntry.getNewPath();
            String pathOld = FILE_SEPARATOR + diffEntry.getOldPath();

            RepoOperation repoOperation = null;
            Iterable<RevCommit> iterable;
            RevCommit revCommit;
            ZonedDateTime commitTime;
            String author;

            try (Repository repo = git.getRepository()) {
                try (RevWalk revWalk = new RevWalk(repo)) {
                    revCommit = revWalk.parseCommit(commitId);
                }
            }
            if (revCommit == null) {
                LogCommand logCommand = git.log().setMaxCount(1);
                iterable = retryingRepositoryOperationFacade.call(logCommand);
                revCommit = iterable.iterator().next();
            }
            commitTime = Instant.ofEpochSecond(revCommit.getCommitTime()).atZone(UTC);
            author = revCommit.getAuthorIdent().getName();

            switch (diffEntry.getChangeType()) {
                case ADD:
                    repoOperation = new RepoOperation(CREATE, pathNew, commitTime, null,
                            revCommit.getId().getName());
                    break;
                case MODIFY:
                    repoOperation = new RepoOperation(UPDATE, pathNew, commitTime, null,
                            revCommit.getId().getName());
                    break;
                case DELETE:
                    repoOperation = new RepoOperation(DELETE, pathOld, commitTime, null,
                            revCommit.getId().getName());
                    break;
                case RENAME:
                    repoOperation = new RepoOperation(MOVE, pathOld, commitTime, pathNew, commitId.getName());
                    break;
                case COPY:
                    repoOperation = new RepoOperation(COPY, pathNew, commitTime, null, commitId.getName());
                    break;
                default:
                    logger.error("Unknown git operation '{}'", diffEntry.getChangeType());
                    break;
            }
            if (repoOperation != null) {
                repoOperation.setAuthor(isEmpty(author) ? "N/A" : author);
                toReturn.add(repoOperation);
            }
        }

        if (logger.isDebugEnabled()) {
            logger.debug("Finished processing '{}' diff entries in '{}' seconds",
                    size, ((System.currentTimeMillis() - startMark) / 1000));
        }
        return toReturn;
    }

    @Override
    public List<PublishingHistoryItem> getPublishingHistory(String siteId, String environment, String pathRegex,
                                                            String publisher, ZonedDateTime fromDate,
                                                            ZonedDateTime toDate, int limit) {
        List<PublishingHistoryItem> toRet = new ArrayList<>();
        Repository publishedRepo = helper.getRepository(siteId, PUBLISHED);
        if (publishedRepo != null) {
            int counter = 0;
            try (Git git = new Git(publishedRepo)) {
                // List all environments
                ListBranchCommand listBranchCommand = git.branchList();
                List<Ref> environments = retryingRepositoryOperationFacade.call(listBranchCommand);
                for (int i = 0; i < environments.size() && counter < limit; i++) {
                    Ref env = environments.get(i);
                    String environmentGit = env.getName();
                    environmentGit = environmentGit.replace(R_HEADS, "");
                    if ((StringUtils.isBlank(environment) && !StringUtils.equals(MASTER, environmentGit))
                            || StringUtils.equals(environment, environmentGit)) {
                        List<RevFilter> filters = new ArrayList<>();
                        if (fromDate != null) {
                            filters.add(CommitTimeRevFilter.after(fromDate.toInstant().toEpochMilli()));
                        }
                        if (toDate != null) {
                            filters.add(CommitTimeRevFilter.before(toDate.toInstant().toEpochMilli()));
                        } else {
                            filters.add(CommitTimeRevFilter.before(Instant.now().toEpochMilli()));
                        }
                        filters.add(NotRevFilter.create(MessageRevFilter.create("Initial commit.")));
                        if (StringUtils.isNotEmpty(publisher)) {
                            User user = userServiceInternal.getUserByIdOrUsername(-1, publisher);
                            filters.add(AuthorRevFilter.create(helper.getAuthorIdent(user).getName()));
                        }
                        LogCommand logCommand = git.log()
                                .add(env.getObjectId())
                                .setRevFilter(AndRevFilter.create(filters));
                        Iterable<RevCommit> branchLog = retryingRepositoryOperationFacade.call(logCommand);

                        Iterator<RevCommit> iterator = branchLog.iterator();
                        while (iterator.hasNext() && counter < limit) {
                            RevCommit revCommit = iterator.next();
                            List<String> files = helper.getFilesInCommit(publishedRepo, revCommit);
                            for (int j = 0; j < files.size() && counter < limit; j++) {
                                String file = files.get(j);
                                Path path = Paths.get(file);
                                String fileName = path.getFileName().toString();
                                if (!ArrayUtils.contains(IGNORE_FILES, fileName)) {
                                    boolean addFile;
                                    if (StringUtils.isNotEmpty(pathRegex)) {
                                        Pattern pattern = Pattern.compile(pathRegex);
                                        Matcher matcher = pattern.matcher(file);
                                        addFile = matcher.matches();
                                    } else {
                                        addFile = true;
                                    }
                                    if (addFile) {
                                        PublishingHistoryItem phi = new PublishingHistoryItem();
                                        phi.setSiteId(siteId);
                                        phi.setPath(file);
                                        phi.setPublishedDate(
                                                Instant.ofEpochSecond(revCommit.getCommitTime()).atZone(UTC));
                                        phi.setPublisher(revCommit.getAuthorIdent().getName());
                                        phi.setEnvironment(environmentGit.replace(R_HEADS, ""));
                                        toRet.add(phi);
                                        counter++;
                                    }
                                }
                            }
                        }
                    }
                }
                git.close();
                toRet.sort((o1, o2) -> o2.getPublishedDate().compareTo(o1.getPublishedDate()));
            } catch (IOException | GitAPIException | UserNotFoundException | ServiceLayerException e) {
                logger.error("Failed to get the deployment history for site '{}'", siteId, e);
            }
        }
        return toRet;
    }

    @Override
    public boolean createSiteFromBlueprint(String blueprintLocation, String site, String sandboxBranch,
                                           Map<String, String> params, String creator) {
        boolean toReturn;
        String gitLockKey = helper.getSandboxRepoLockKey(site);
        generalLockService.lock(gitLockKey);
        try {
            // create git repository for site content
            toReturn = helper.createSandboxRepository(site, sandboxBranch);

            if (toReturn) {
                // copy files from blueprint
                toReturn = helper.copyContentFromBlueprint(blueprintLocation, site);
            }

            if (toReturn) {
                // update site name variable inside config files
                toReturn = helper.updateSiteNameConfigVar(site);
            }

            if (toReturn) {
                toReturn = helper.replaceParameters(site, params);
            }

            if (toReturn) {
                toReturn = helper.addGitIgnoreFiles(site);
            }

            if (toReturn) {
                // commit everything so it is visible
                toReturn = helper.performInitialCommit(site, helper.getCommitMessage(REPO_INITIAL_COMMIT_COMMIT_MESSAGE),
                        sandboxBranch, creator);
            }
        } finally {
            generalLockService.unlock(gitLockKey);
        }

        return toReturn;
    }

    @Override
    public Set<String> publish(String site, String sandboxBranch, List<DeploymentItemTO> deploymentItems, String environment,
                        String author, String comment) throws DeploymentException {
        if (CollectionUtils.isEmpty(deploymentItems)) {
            return Collections.emptySet();
        }
        String gitLockKey = helper.getPublishedRepoLockKey(site);
        generalLockService.lock(gitLockKey);
        try {
            Repository repo = helper.getRepository(site, PUBLISHED);
            boolean repoCreated = false;
            if (Objects.isNull(repo)) {
                helper.createPublishedRepository(site, sandboxBranch);
                repo = helper.getRepository(site, PUBLISHED);
                repoCreated = Objects.nonNull(repo);
            }
            String path;
            String sandboxBranchName = sandboxBranch;
            if (isEmpty(sandboxBranchName)) {
                sandboxBranchName = studioConfiguration.getProperty(REPO_SANDBOX_BRANCH);
            }

            String sandboxLastCommit;
            try (Git git = new Git(repo)) {
                String inProgressBranchName = environment + IN_PROGRESS_BRANCH_NAME_SUFFIX;

                // fetch "origin/master"
                logger.debug("Fetch from sandbox in site '{}'", site);
                FetchCommand fetchCommand = git.fetch();
                retryingRepositoryOperationFacade.call(fetchCommand);

                // checkout master and pull from sandbox
                logger.debug("Checkout published/master branch in site '{}'", site);
                try {
                    // First delete it in case it already exists (ignored if it does not exist)
                    resetIfNeeded(repo, git);

                    Ref ref = repo.exactRef(R_HEADS + sandboxBranchName);
                    boolean createBranch = (ref == null);

                    checkoutBranch(git, sandboxBranchName, createBranch);

                    logger.debug("Delete 'in-progress' branch, in case it was not cleaned up in site '{}'", site);
                    deleteBranches(git, inProgressBranchName);

                    PullCommand pullCommand = git.pull().
                            setRemote(DEFAULT_REMOTE_NAME)
                            .setRemoteBranchName(sandboxBranchName)
                            .setStrategy(THEIRS);
                    retryingRepositoryOperationFacade.call(pullCommand);

                    sandboxLastCommit = repo.resolve(HEAD).getName();
                    logger.debug("Publishing from HEAD '{}' in site '{}'", sandboxLastCommit, site);
                } catch (RefNotFoundException e) {
                    logger.error("Failed to checkout published/master and to pull content from sandbox " +
                            "in site '{}'", site, e);
                    throw new DeploymentException(format("Failed to checkout published/master and to pull " +
                            "content from sandbox in site '%s'", site), e);
                }

                // checkout environment branch
                logger.debug("Ensure target branch '{}' exists in site '{}'", environment, site);
                ensureEnvironmentBranch(site, environment, repo, sandboxBranchName);

                try {
                    // Create in progress branch
                    logger.debug("Create in-progress branch in site '{}'", site);
                    CheckoutCommand checkoutCommand = git.checkout()
                            .setCreateBranch(true)
                            .setForceRefUpdate(true)
                            .setStartPoint(environment)
                            .setUpstreamMode(TRACK)
                            .setName(inProgressBranchName);
                    retryingRepositoryOperationFacade.call(checkoutCommand);
                } catch (GitAPIException e) {
                    logger.error("Failed to create in-progress published branch in site '{}'", site, e);
                    throw e;
                }

                Set<String> deployedPackages = new HashSet<>();
                logger.debug("Checkout deployed files started for site '{}'", site);
                String currentPackageId = deploymentItems.getFirst().getPackageId();
                // TODO: SJ: Review the following code and refactor for better performance
                // TODO: The logic should be something like:
                // TODO: If item doesn't exist in git, the repo was reset and the commit ID doesn't mean anything
                // TODO:   skip this file
                // TODO: If the commit ID is null, use HEAD
                // TODO: Publish the file

                CheckoutCommand checkout = git.checkout();
                checkout.setStartPoint(sandboxLastCommit);
                for (DeploymentItemTO deploymentItem : deploymentItems) {
                    path = helper.getGitPath(deploymentItem.getPath());
                    // The commit ID is not null and the content exists in the published repository OR
                    // The commit ID was null and it was set to HEAD to avoid the null issue
                    logger.debug("Publish to the temporary branch path '{}' site '{}' commit ID '{}'",
                            path, site, sandboxLastCommit);

                    checkout.addPath(path);

                    if (deploymentItem.isMove()) {
                        if (!StringUtils.equals(deploymentItem.getPath(), deploymentItem.getOldPath())) {
                            String oldPath = helper.getGitPath(deploymentItem.getOldPath());
                            RmCommand rmCommand = git.rm().addFilepattern(oldPath).setCached(false);
                            retryingRepositoryOperationFacade.call(rmCommand);
                            cleanUpMoveFolders(git, oldPath);
                        }
                    }

                    if (deploymentItem.isDelete()) {
                        // If old path exists, that means the item has not been published after rename, delete the old path instead
                        String deletePath = helper.getGitPath(defaultIfEmpty(deploymentItem.getOldPath(), deploymentItem.getPath()));
                        boolean isPage = deletePath.endsWith(FILE_SEPARATOR + INDEX_FILE);
                        RmCommand rmCommand = git.rm().addFilepattern(deletePath).setCached(false);
                        retryingRepositoryOperationFacade.call(rmCommand);
                        Path parentToDelete = Paths.get(path).getParent();
                        deleteParentFolder(git, parentToDelete, isPage);
                    }
                    String packageId = deploymentItem.getPackageId();
                    if (StringUtils.isNotEmpty(packageId)) {
                        deployedPackages.add(deploymentItem.getPackageId());
                    }

                    itemServiceInternal.updateLastPublishedOn(site, deploymentItem.getPath(),
                            DateUtils.getCurrentTime());

                    if (!StringUtils.equals(currentPackageId, deploymentItem.getPackageId())) {
                        currentPackageId = deploymentItem.getPackageId();
                        publishingProgressServiceInternal.updateObserver(site, currentPackageId);
                    } else {
                        publishingProgressServiceInternal.updateObserver(site);
                    }
                } // end of for loop

                retryingRepositoryOperationFacade.call(checkout);

                // All deployable files are now checked out in the temporary in-progress publishing branch
                logger.debug("Checkout deployed files completed for site '{}'", site);

                // commit all deployed files
                String commitMessage = studioConfiguration.getProperty(REPO_PUBLISHED_COMMIT_MESSAGE);

                User user = userServiceInternal.getUserByIdOrUsername(-1, author);
                PersonIdent authorIdent = helper.getAuthorIdent(user);

                commitMessage = commitMessage.replace("{username}", author);
                commitMessage =
                        commitMessage.replace("{datetime}",
                                DateUtils.getCurrentTime().format(
                                        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HHmmssSSSX")));
                commitMessage = commitMessage.replace("{source}", "UI");
                commitMessage = commitMessage.replace("{message}", comment);
                StringBuilder sbPackage = new StringBuilder();
                for (String p : deployedPackages) {
                    sbPackage.append(p).append(" ");
                }
                commitMessage = commitMessage.replace("{commit_id}", sandboxLastCommit);
                commitMessage = commitMessage.replace("{package_id}", sbPackage.toString().trim());

                String prologue = studioConfiguration.getProperty(REPO_COMMIT_MESSAGE_PROLOGUE);
                String postscript = studioConfiguration.getProperty(REPO_COMMIT_MESSAGE_POSTSCRIPT);
                StringBuilder sbCommitMessage = new StringBuilder();
                if (StringUtils.isNotEmpty(prologue)) {
                    sbCommitMessage.append(prologue).append("\n\n");
                }
                sbCommitMessage.append(commitMessage);
                if (StringUtils.isNotEmpty(postscript)) {
                    sbCommitMessage.append("\n\n").append(postscript);
                }

                logger.debug("Git commit all published items for site '{}' started", site);
                CommitCommand commitCommand =
                        git.commit().setMessage(sbCommitMessage.toString()).setAuthor(authorIdent);
                RevCommit revCommit = retryingRepositoryOperationFacade.call(commitCommand);
                logger.debug("Git commit all published items for site '{}' completed", site);

                int commitTime = revCommit.getCommitTime();

                // tag
                ZonedDateTime tagDate2 = Instant.ofEpochSecond(commitTime).atZone(UTC);
                String publishDate = DateUtils.formatCurrentTime("yyyy-MM-dd'T'HHmmssSSSX");
                String tagName2 = DateUtils.formatDate(tagDate2, "yyyy-MM-dd'T'HHmmssSSSX") +
                        "_published_on_" + publishDate;
                PersonIdent authorIdent2 = helper.getAuthorIdent(user);

                logger.debug("Git tag started for site '{}'", site);
                TagCommand tagCommand =
                        git.tag().setTagger(authorIdent2).setName(tagName2).setMessage(commitMessage);
                retryingRepositoryOperationFacade.call(tagCommand);
                logger.debug("Git tag completed for site '{}'", site);

                // Checkout the publishing target branch
                logger.debug("Checkout publishing target branch '{}' for site '{}'", environment, site);
                checkoutBranch(git, environment);

                Ref branchRef = repo.findRef(inProgressBranchName);

                // merge in-progress branch
                logger.debug("Merge the in-progress branch into the target branch '{}' for site '{}'",
                        environment, site);
                MergeCommand mergeCommand = git.merge().setCommit(true).include(branchRef);
                retryingRepositoryOperationFacade.call(mergeCommand);

                // clean up
                logger.debug("Delete the in-progress branch (clean up) for site '{}'", site);
                deleteBranches(git, inProgressBranchName);

                if (repoCreated) {
                    siteService.setPublishedRepoCreated(site);
                }
            }
            // We don't fail individual items here
            return Collections.emptySet();
        } catch (Exception e) {
            logger.error("Failed to publish site '{}' to publishing target '{}'",
                    site, environment, e);
            throw new DeploymentException(format("Failed to publish site '%s' to publishing target " +
                            "'%s'", site, environment), e);
        } finally {
            generalLockService.unlock(gitLockKey);
        }
    }

    /**
     * Creates environment branch if it does not exist.
     * This method will create a branch in the given repository.
     * The starting point of the new branch will be chosen from the following rules:
     * <ul>
     *     <li>If the environment is live, the sandbox branch will be used</li>
     *     <li>If the environment is not live (staging), the live branch will be used if it exists. Otherwise it will use the sandbox branch</li>
     * </ul>
     *
     * @param site              the site id
     * @param environment       the publishing target
     * @param repo              git repo
     * @param sandboxBranchName sandbox repository branch name
     * @throws IOException if an I/O error occurs while verifying branch existence
     */
    private void ensureEnvironmentBranch(String site, String environment, Repository repo, String sandboxBranchName) throws IOException {
        if (branchExists(repo, environment)) {
            return;
        }
        String liveEnvironment = servicesConfig.getLiveEnvironment(site);
        boolean liveExists = branchExists(repo, liveEnvironment);
        String baseBranch = liveExists ? liveEnvironment : sandboxBranchName;
        createEnvironmentBranch(site, baseBranch, environment);
    }

    protected void resetIfNeeded(Repository repo, Git git) throws IOException, GitAPIException {
        String currentBranch = repo.getBranch();
        if (currentBranch.endsWith(IN_PROGRESS_BRANCH_NAME_SUFFIX)) {
            ResetCommand resetCommand = git.reset().setMode(HARD);
            retryingRepositoryOperationFacade.call(resetCommand);
        }
    }

    protected void checkoutBranch(Git git, String name, boolean create) throws GitAPIException {
        CheckoutCommand checkoutCommand = git.checkout()
                                             .setName(name)
                                             .setCreateBranch(create);
        retryingRepositoryOperationFacade.call(checkoutCommand);
    }

    protected void checkoutBranch(Git git, String name) throws GitAPIException {
        checkoutBranch(git, name, false);
    }

    protected void deleteBranches(Git git, String... names) throws GitAPIException {
        DeleteBranchCommand deleteCommand = git.branchDelete()
                                               .setForce(true)
                                               .setBranchNames(names);

        retryingRepositoryOperationFacade.call(deleteCommand);
    }

    protected boolean branchExists(Repository repo, String branch) throws IOException {
        return repo.resolve(branch) != null;
    }

    private void cleanUpMoveFolders(Git git, String path) throws GitAPIException, IOException {
        Path parentToDelete = Paths.get(path).getParent();
        boolean isPage = path.endsWith(FILE_SEPARATOR + INDEX_FILE);
        deleteParentFolder(git, parentToDelete, isPage);
        Path testDelete = Paths.get(git.getRepository().getDirectory().getParent(), parentToDelete.toString());
        File testDeleteFile = testDelete.toFile();
        if (!testDeleteFile.exists()) {
            cleanUpMoveFolders(git, parentToDelete.toString());
        }
    }

    private void deleteParentFolder(Git git, Path parentFolder, boolean wasPage) throws GitAPIException, IOException {
        String parent = parentFolder.toString();
        String folderToDelete = helper.getGitPath(parent);
        Path toDelete = Paths.get(git.getRepository().getDirectory().getParent(), parent);
        if (Files.exists(toDelete)) {
            try (Stream<Path> dirStream = Files.walk(toDelete);
                 Stream<Path> fileStream = Files.walk(toDelete, 1)) {
                List<String> dirs = dirStream.filter(x -> !x.equals(toDelete))
                                             .filter(Files::isDirectory)
                                             .map(y -> y.getFileName().toString())
                                             .collect(Collectors.toList());
                List<String> files = fileStream.filter(x -> !x.equals(toDelete))
                                               .filter(Files::isRegularFile)
                                               .map(y -> y.getFileName().toString())
                                               .collect(Collectors.toList());
                if (wasPage ||
                        (CollectionUtils.isEmpty(dirs) &&
                                (CollectionUtils.isEmpty(files) || files.size() < 2 && files.get(0).equals(EMPTY_FILE)))) {
                    if (CollectionUtils.isNotEmpty(dirs)) {
                        for (String child : dirs) {
                            Path childToDelete = Paths.get(folderToDelete, child);
                            deleteParentFolder(git, childToDelete, false);
                            RmCommand rmCommand = git.rm()
                                    .addFilepattern(folderToDelete + FILE_SEPARATOR + child + FILE_SEPARATOR + "*")
                                    .setCached(false);
                            retryingRepositoryOperationFacade.call(rmCommand);
                        }
                    }
                    if (CollectionUtils.isNotEmpty(files)) {
                        for (String child : files) {
                            RmCommand rmCommand = git.rm()
                                    .addFilepattern(folderToDelete + FILE_SEPARATOR + child)
                                    .setCached(false);
                            retryingRepositoryOperationFacade.call(rmCommand);
                        }
                    }
                }
            }
        }
    }

    @Override
    public boolean repositoryExists(String siteId) {
        boolean exists = false;
        Path siteSandboxRepoPath = helper.buildRepoPath(GitRepositories.SANDBOX, siteId).resolve(GIT_ROOT);
        if (Files.exists(siteSandboxRepoPath)) {
            exists = commitIdExists(siteId, HEAD);
        }
        return exists;
    }

    @Override
    public boolean commitIdExists(String site, String commitId) {
        return commitIdExists(site, SANDBOX, commitId);
    }

    @Override
    public boolean commitIdExists(String site, GitRepositories repoType, String commitId) {
        boolean toRet = false;
        try {
            Repository repo = helper.getRepository(site, repoType);
            if (repo != null) {
                ObjectId objCommitId = repo.resolve(commitId);
                if (objCommitId != null) {
                    RevCommit revCommit = repo.parseCommit(objCommitId);
                    if (revCommit != null) {
                        toRet = true;
                    }
                }
            }
        } catch (IOException e) {
            logger.info("Commit ID '{}' doesn't exist in repo '{}' for site '{}'", commitId, repoType, site);
        }
        return toRet;
    }

    @Override
    public boolean createSiteCloneRemote(String siteId, String sandboxBranch, String remoteName, String remoteUrl,
                                         String remoteBranch, boolean singleBranch, String authenticationType,
                                         String remoteUsername, String remotePassword, String remoteToken,
                                         String remotePrivateKey, Map<String, String> params, boolean createAsOrphan,
                                         String creator)
            throws InvalidRemoteRepositoryException, InvalidRemoteRepositoryCredentialsException,
            RemoteRepositoryNotFoundException, ServiceLayerException {
        boolean toReturn;

        // Clone the remote git repository
        logger.debug("Creating site '{}' as a clone of remote repository '{} ({})'", siteId, remoteName, remoteUrl);
        String gitLockKey = helper.getSandboxRepoLockKey(siteId);
        generalLockService.lock(gitLockKey);
        try {
            toReturn = helper.createSiteCloneRemoteGitRepo(siteId, sandboxBranch, remoteName, remoteUrl, remoteBranch,
                    singleBranch, authenticationType, remoteUsername, remotePassword, remoteToken, remotePrivateKey,
                    createAsOrphan, creator);

            if (toReturn) {
                try {
                    if (createAsOrphan) {
                        removeRemote(siteId, remoteName);
                    } else {
                        insertRemoteToDb(siteId, remoteName, remoteUrl, authenticationType, remoteUsername, remotePassword,
                                remoteToken, remotePrivateKey);
                    }
                } catch (CryptoException e) {
                    throw new ServiceLayerException(e);
                }

                // Update the siteName variable inside the config files
                logger.debug("Update siteName configuration variables for site '{}'", siteId);
                toReturn = helper.updateSiteNameConfigVar(siteId);

                if (toReturn) {
                    toReturn = helper.replaceParameters(siteId, params);
                }

                if (toReturn) {
                    // Commit everything so it is visible
                    logger.debug("Perform initial commit for site '{}'", siteId);
                    toReturn = helper.performInitialCommit(siteId,
                            helper.getCommitMessage(REPO_INITIAL_COMMIT_COMMIT_MESSAGE), sandboxBranch, creator);
                }
            } else {
                logger.error("Failed to create site '{}' by cloning remote repository '{} ({})'",
                        siteId, remoteName, remoteUrl);
            }
        } finally {
            generalLockService.unlock(gitLockKey);
        }
        return toReturn;
    }

    @Override
    public boolean removeRemote(String siteId, String remoteName) {
        logger.debug("Remove remote '{}' from the sandbox repo in the site '{}'", remoteName, siteId);
        Repository repo = helper.getRepository(siteId, SANDBOX);
        try (Git git = new Git(repo)) {
            RemoteRemoveCommand remoteRemoveCommand = git.remoteRemove();
            remoteRemoveCommand.setRemoteName(remoteName);
            retryingRepositoryOperationFacade.call(remoteRemoveCommand);

            ListBranchCommand listBranchCommand = git.branchList()
                    .setListMode(ListBranchCommand.ListMode.REMOTE);
            List<Ref> resultRemoteBranches = retryingRepositoryOperationFacade.call(listBranchCommand);

            List<String> branchesToDelete = new ArrayList<>();
            for (Ref remoteBranchRef : resultRemoteBranches) {
                if (remoteBranchRef.getName().startsWith(Constants.R_REMOTES + remoteName)) {
                    branchesToDelete.add(remoteBranchRef.getName());
                }
            }
            if (CollectionUtils.isNotEmpty(branchesToDelete)) {
                deleteBranches(git, branchesToDelete.toArray(new String[]{}));
            }

        } catch (GitAPIException e) {
            logger.error("Failed to remove remote '{}' in site '{}'", remoteName, siteId, e);
            return false;
        }

        logger.debug("Remove remote record from the database where the remote is '{}' in site '{}'",
                remoteName, siteId);
        Map<String, String> params = new HashMap<>();
        params.put("siteId", siteId);
        params.put("remoteName", remoteName);
        retryingDatabaseOperationFacade.retry(() -> remoteRepositoryDAO.deleteRemoteRepository(params));

        return true;
    }

    private void insertRemoteToDb(String siteId, String remoteName, String remoteUrl,
                                  String authenticationType, String remoteUsername, String remotePassword,
                                  String remoteToken, String remotePrivateKey) throws CryptoException {
        logger.debug("Insert git remote '{}' in site '{}' into the database", remoteName, siteId);
        Map<String, String> params = new HashMap<>();
        params.put("siteId", siteId);
        params.put("remoteName", remoteName);
        params.put("remoteUrl", remoteUrl);
        params.put("authenticationType", authenticationType);
        params.put("remoteUsername", remoteUsername);

        if (StringUtils.isNotEmpty(remotePassword)) {
            // Encrypt password before inserting to database
            String hashedPassword = encryptor.encrypt(remotePassword);
            params.put("remotePassword", hashedPassword);
        } else {
            params.put("remotePassword", remotePassword);
        }
        if (StringUtils.isNotEmpty(remoteToken)) {
            // Encrypt token before inserting to database
            String hashedToken = encryptor.encrypt(remoteToken);
            params.put("remoteToken", hashedToken);
        } else {
            params.put("remoteToken", remoteToken);
        }
        if (StringUtils.isNotEmpty(remotePrivateKey)) {
            // Encrypt private key before inserting to database
            String hashedPrivateKey = encryptor.encrypt(remotePrivateKey);
            params.put("remotePrivateKey", hashedPrivateKey);
        } else {
            params.put("remotePrivateKey", remotePrivateKey);
        }

        // Insert site remote record into database
        retryingDatabaseOperationFacade.retry(() -> remoteRepositoryDAO.insertRemoteRepository(params));
    }

    @Override
    public void checkContentExists(String site, String path) throws ServiceLayerException {
        if (!contentExists(site, path)) {
            throw new ContentNotFoundException(path, site, format("Content does not exist at '%s' for site '%s'", path, site));
        }
    }

    @Override
    public boolean deleteSite(String siteId) {
        // Destroy site context
        contextManager.destroyContext(siteId);
        // Delete git repositories (sandbox and published)
        // The helper will take care of locking the repos
        return helper.deleteSiteGitRepo(siteId);
    }

    @Override
    public boolean shallowContentExists(String site, String path) {
        return Files.exists(helper.buildRepoPath(SANDBOX, site).resolve(helper.getGitPath(path)));
    }

    @Override
    public boolean contentExists(String site, String path) {
        boolean toReturn = false;
        try {
            Repository repo = helper.getRepository(site, isEmpty(site) ? GLOBAL : SANDBOX);
            if (repo != null ) {

                RevTree tree = helper.getTreeForLastCommit(repo);
                try (TreeWalk tw = TreeWalk.forPath(repo, helper.getGitPath(path), tree)) {
                    // Check if the array of items is not null, and since we have an absolute path to the item,
                    // pick the first item in the list
                    if (tw != null && tw.getObjectId(0) != null) {
                        toReturn = true;
                        tw.close();
                    } else if (tw == null) {
                        String gitPath = helper.getGitPath(path);
                        if (isEmpty(gitPath) || gitPath.equals(".")) {
                            toReturn = true;
                        }
                    }
                } catch (IOException e) {
                    logger.debug("Content not found for site '{}' path '{}'", site, path, e);
                }
            }
        } catch (Exception e) {
            logger.error("Failed to create RevTree for site '{}' path '{}'", site, path, e);
        }
        return toReturn;
    }

    @Override
    public String getRepoLastCommitId(final String site) {
        String toReturn = EMPTY;
        String gitLockKey = helper.getSandboxRepoLockKey(site, true);
        generalLockService.lock(gitLockKey);
        try {
            Repository repository = helper.getRepository(site, isEmpty(site) ? GLOBAL : SANDBOX);
            if (repository != null) {
                ObjectId commitId = repository.resolve(HEAD);
                if (commitId != null) {
                    toReturn = commitId.getName();
                }
            }
        } catch (IOException e) {
            logger.error("Failed to get the last commit ID in site '{}'", site, e);
        } finally {
            generalLockService.unlock(gitLockKey);
        }

        return toReturn;
    }

    @Override
    public Item getItem(String siteId, String path, boolean flatten) {
        var context = contextManager.getContext(siteId);
        return contentStoreService.getItem(context, null, path, null, flatten);
    }

    @Override
    public long getContentSize(final String site, final String path) {
        // TODO: SJ: Reconsider this implementation for blob store backed repos
        try {
            Repository repo = helper.getRepository(site, isEmpty(site) ? GLOBAL : SANDBOX);
            RevTree tree = helper.getTreeForLastCommit(repo);
            try (TreeWalk tw = TreeWalk.forPath(repo, helper.getGitPath(path), tree)) {
                if (tw != null && tw.getObjectId(0) != null) {
                    ObjectId id = tw.getObjectId(0);
                    ObjectLoader objectLoader = repo.open(id);
                    return objectLoader.getSize();
                }
            }
        } catch (IOException e) {
            logger.error("Failed to get content size for path '{}' in site '{}'", path, site, e);
        }
        return -1L;
    }

    @Override
    public String getLastEditCommitId(String siteId, String path) {
        String toReturn = EMPTY;
        String gitLockKey = helper.getSandboxRepoLockKey(siteId, true);
        generalLockService.lock(gitLockKey);
        try {
            Repository repository = helper.getRepository(siteId, isEmpty(siteId) ? GLOBAL : SANDBOX);
            if (repository != null) {
                ObjectId head = repository.resolve(HEAD);
                String gitPath = helper.getGitPath(path);
                try (Git git = new Git(repository)) {
                    LogCommand logCommand =  git.log().add(head).addPath(gitPath);
                    Iterable<RevCommit> commits = retryingRepositoryOperationFacade.call(logCommand);
                    Iterator<RevCommit> iterator = commits.iterator();
                    if (iterator.hasNext()) {
                        RevCommit revCommit = iterator.next();
                        toReturn = revCommit.getName();
                    }
                } catch (IOException | GitAPIException e) {
                    logger.error("Failed to get the history for content item at site '{}' path '{}'", siteId, path);
                }
            }
        } catch (IOException e) {
            logger.error("Failed to get the last commit ID in site '{}' path '{}'", siteId, path, e);
        } finally {
            generalLockService.unlock(gitLockKey);
        }

        return toReturn;
    }

    @Override
    @LogExecutionTime
    public void forAllSitePaths(String site,
                                ThrowingConsumer<String> directoryProcessor,
                                ThrowingConsumer<String> fileProcessor)
            throws Exception {
        Repository repository = helper.getRepository(site, isEmpty(site) ? GLOBAL : SANDBOX);
        try (TreeWalk treeWalk = new TreeWalk(repository)) {
            RevCommit commit = repository.parseCommit(repository.resolve(HEAD));
            treeWalk.addTree(commit.getTree());
            treeWalk.setRecursive(false);
            while (treeWalk.next()) {
                if (treeWalk.isSubtree()) {
                    directoryProcessor.acceptWithException(prependIfMissing(treeWalk.getPathString(), FILE_SEPARATOR));
                    treeWalk.enterSubtree();
                } else {
                    fileProcessor.acceptWithException(prependIfMissing(treeWalk.getPathString(), FILE_SEPARATOR));
                }
            }
        }
    }

    @Override
    public DetailedItem.Environment getItemEnvironmentProperties(String siteId, GitRepositories repoType,
                                                                 String environment, String path) {
        DetailedItem.Environment environmentData = new DetailedItem.Environment();
        try (Repository repo = helper.getRepository(siteId, repoType)) {
            if (Objects.nonNull(repo)) {
                RevTree tree = getTree(repo, environment);
                if (Objects.nonNull(tree)) {
                    populateProperties(siteId, repo, environmentData, path, environment);
                }
            }
        } catch (IOException e) {
            logger.error("Failed to get the environment properties for site '{}' path '{}' environment '{}'",
                    siteId, path, environment);
        }
        return environmentData;
    }

    private RevTree getTree(Repository repository, String branch) throws IOException {
        ObjectId lastCommitId = repository.resolve(R_HEADS + branch );

        if (Objects.nonNull(lastCommitId)) {
            try (RevWalk revWalk = new RevWalk(repository)) {
                RevCommit commit = revWalk.parseCommit(lastCommitId);

                return commit.getTree();
            }
        } else {
            return null;
        }
    }

    private void populateProperties(String siteId, Repository repository, DetailedItem.Environment environment,
                                    String path, String branch) throws IOException {
        // TODO: SJ: This seems to fail silently if repository is null, fix
        if (repository != null) {
            ObjectId head = repository.resolve(R_HEADS + branch);
            String gitPath = helper.getGitPath(path);
            try (Git git = new Git(repository)) {
                LogCommand logCommand = git.log().add(head).addPath(gitPath);
                Iterable<RevCommit> commits = retryingRepositoryOperationFacade.call(logCommand);
                Iterator<RevCommit> iterator = commits.iterator();
                if (iterator.hasNext()) {
                    RevCommit revCommit = iterator.next();
                    environment.setDatePublished(Instant.ofEpochSecond(revCommit.getCommitTime()).atZone(UTC));
                    String publisherGit = revCommit.getAuthorIdent().getName();
                    User publisher;
                    try {
                        publisher = userServiceInternal.getUserByGitName(publisherGit);
                    } catch (ServiceLayerException | UserNotFoundException e) {
                        logger.debug("Publisher user not found for site '{}' path '{}'. Using git repo user instead.",
                                siteId, path);
                        publisher = userServiceInternal.getUserByIdOrUsername(-1, GIT_REPO_USER_USERNAME);
                    }
                    environment.setPublisher(publisher.getUsername());
                }
            } catch (IOException | GitAPIException | UserNotFoundException | ServiceLayerException e) {
                logger.error("Failed to get the repository properties for content at site '{}' path '{}'",
                        siteId, path);
            }
            environment.setDateScheduled(publishRequestDao.getScheduledDateForEnvironment(siteId, path, branch,
                    PublishRequest.State.READY_FOR_LIVE, DateUtils.getCurrentTime()));
        }
    }

    @Override
    public String getPreviousCommitId(String siteId, String commitId) {
        String toReturn = EMPTY;
        try {
            Repository repository = helper.getRepository(siteId, isEmpty(siteId) ? GLOBAL : SANDBOX);
            if (repository != null) {
                ObjectId head = repository.resolve(HEAD);
                try (Git git = new Git(repository)) {
                    LogCommand logCommand = git.log().add(head);
                    Iterable<RevCommit> commits = retryingRepositoryOperationFacade.call(logCommand);
                    Iterator<RevCommit> iterator = commits.iterator();
                    boolean found = false;
                    while (!found && iterator.hasNext()) {
                        RevCommit revCommit = iterator.next();
                        if (StringUtils.equals(commitId, revCommit.getName())) {
                            found = true;
                            if (iterator.hasNext()) {
                                revCommit = iterator.next();
                                toReturn = revCommit.getName();
                            }
                        }
                    }
                }
            }
        } catch (IOException | GitAPIException e) {
            logger.error("Failed to get the previous commit ID in site '{}' commit ID '{}'",
                    siteId, commitId, e);
        }

        return toReturn;
    }

    @Override
    public Optional<Resource> getContentByCommitId(String site, String path, String commitId) {
        try {
            Repository repo = helper.getRepository(site, isEmpty(site) ? GLOBAL : SANDBOX);
            RevTree tree = helper.getTreeForCommit(repo, commitId);
            if (tree != null) {
                try (TreeWalk tw = TreeWalk.forPath(repo, helper.getGitPath(path), tree)) {
                    if (tw != null) {
                        ObjectId id = tw.getObjectId(0);
                        ObjectLoader objectLoader = repo.open(id);
                        if (OBJ_BLOB == objectLoader.getType()) {
                            return Optional.of(new GitResource(objectLoader));
                        }
                        return Optional.empty();
                    }
                }
            }
        } catch (IOException e) {
            logger.error("Failed to get content from file at site '{}' path '{}' with commit ID '{}'",
                    site, path, commitId, e);
        }
        return Optional.empty();
    }

    @Override
    public boolean publishedRepositoryExists(String siteId) {
        return Objects.nonNull(helper.getRepository(siteId, PUBLISHED));
    }

    @Override
    public void initialPublish(String siteId) throws SiteNotFoundException {
        var siteFeed = siteService.getSite(siteId);
        String sandboxBranch = siteFeed.getSandboxBranch();
        // Create published repo
        var created = helper.createPublishedRepository(siteId, sandboxBranch);
        if (created) {
            // Create staging branch
            if (servicesConfig.isStagingEnvironmentEnabled(siteId)) {
                createEnvironmentBranch(siteId, sandboxBranch,
                        servicesConfig.getStagingEnvironment(siteId));
            }
            // Create live branch
            createEnvironmentBranch(siteId, sandboxBranch, servicesConfig.getLiveEnvironment(siteId));
            siteService.setPublishedRepoCreated(siteId);
        }

        logger.info("Completed the initial publish of the site '{}'", siteId);
    }

    private void createEnvironmentBranch(String siteId, String startPoint, String environment) {
        Repository repository = helper.getRepository(siteId, PUBLISHED);
        try (Git git = new Git(repository)) {
            CheckoutCommand checkoutCommand = git.checkout()
                    .setOrphan(true)
                    .setForceRefUpdate(true)
                    .setStartPoint(startPoint)
                    .setUpstreamMode(TRACK)
                    .setName(environment);
            retryingRepositoryOperationFacade.call(checkoutCommand);

            CommitCommand commitCommand = git.commit()
                    .setMessage(helper.getCommitMessage(REPO_INITIAL_PUBLISH_COMMIT_MESSAGE))
                    .setAllowEmpty(true);
            retryingRepositoryOperationFacade.call(commitCommand);
        } catch (GitAPIException e) {
            logger.error("Failed to create the publishing target branch '{}' in the published repo for " +
                    "site '{}'", environment, siteId, e);
        }
    }

    @Override
    public RepositoryChanges publishAll(String siteId, String publishingTarget, String comment) {
        // this method should not be called
        throw new UnsupportedOperationException();
    }

    @Override
    public RepositoryChanges preparePublishAll(String siteId, String publishingTarget) throws ServiceLayerException {
        // get the published repo
        SiteFeed site = siteService.getSite(siteId);
        Repository repo = helper.getRepository(siteId, GitRepositories.PUBLISHED);
        // if the published repo doesn't exist yet, trigger an initial publish
        if (repo == null) {
            logger.info("Prepare for initial publish in site '{}'", siteId);
            initialPublish(siteId);
            return new RepositoryChanges(true);
        }
        String repoLockKey = helper.getPublishedRepoLockKey(siteId);
        generalLockService.lock(repoLockKey);
        try (Git git = Git.wrap(repo)) {
            resetIfNeeded(repo, git);
            String inProgressBranchName = publishingTarget + IN_PROGRESS_BRANCH_NAME_SUFFIX;
            // checkout master and pull from sandbox
            checkoutBranch(git, site.getSandboxBranch());
            retryingRepositoryOperationFacade.call(git.pull()
                    .setRemote(DEFAULT_REMOTE_NAME)
                    .setStrategy(THEIRS));
            // check if the target branch exists,
            boolean branchExist = branchExists(repo, publishingTarget);
            boolean stagingTarget = publishingTarget.equals(servicesConfig.getStagingEnvironment(siteId));
            if (!branchExist && !stagingTarget) {
                logger.error("Publishing target '{}' not found in site '{}'", publishingTarget, siteId);
                throw new PublishedRepositoryNotFoundException(format("Publishing target '%s' not " +
                        "found in site '%s'", publishingTarget, siteId));
            }
            // checkout target branch
            boolean createBranch = !branchExist && stagingTarget;
            checkoutBranch(git, publishingTarget, createBranch);

            // checkout temp branch
            checkoutBranch(git, inProgressBranchName, true);
            // delete all files
            File[] files = repo.getWorkTree()
                    .listFiles((FileFilter) new NotFileFilter(new PrefixFileFilter(DOT_GIT)));
            for (File file : files) {
                if (file.isDirectory()) {
                    FileUtils.deleteDirectory(file);
                } else {
                    file.delete();
                }
            }
            // checkout all files from master
            retryingRepositoryOperationFacade.call(git.checkout()
                                                      .setStartPoint(site.getSandboxBranch())
                                                      .setAllPaths(true));

            Status status = git.status().call();
            Set<String> updatedPaths = new HashSet<>();
            updatedPaths.addAll(status.getAdded());
            updatedPaths.addAll(status.getChanged());
            Set<String> deletedPaths = new HashSet<>(status.getMissing());

            // remove files from the restricted list
            List<String> patterns = studioConfiguration.getList(CONFIGURATION_PUBLISHING_BLACKLIST_REGEX,
                    String.class);

            Set<String> ignored = union(updatedPaths, deletedPaths).stream()
                    .filter(path ->
                            RegexUtils.matchesAny(path, patterns))
                    .collect(toSet());
            if (CollectionUtils.isNotEmpty(ignored)) {
                RmCommand rm = git.rm();
                ignored.forEach(rm::addFilepattern);
                retryingRepositoryOperationFacade.call(rm);

                updatedPaths.removeAll(ignored);
                deletedPaths.removeAll(ignored);
            }

            // add deleted files (this is not done automatically by checkout)
            if (CollectionUtils.isNotEmpty(deletedPaths)) {
                AddCommand add = git.add().setUpdate(true);
                deletedPaths.forEach(add::addFilepattern);
                retryingRepositoryOperationFacade.call(add);
            }

            return new RepositoryChanges(updatedPaths, deletedPaths);
        } catch (GitAPIException | IOException e) {
            throw new ServiceLayerException("Error publishing all changes for site " + siteId + " to target " +
                    publishingTarget, e);
        }
    }

    @Override
    public void completePublishAll(String siteId, String publishingTarget, RepositoryChanges changes, String comment)
            throws ServiceLayerException {
        if (changes.isInitialPublish()) {
            return;
        }
        String repoLockKey = helper.getPublishedRepoLockKey(siteId);
        try {
            logger.info("Perform Publish All for site '{}' to target '{}'", siteId, publishingTarget);
            String inProgressBranchName = publishingTarget + IN_PROGRESS_BRANCH_NAME_SUFFIX;
            Repository repo = helper.getRepository(siteId, GitRepositories.PUBLISHED);
            try (Git git = Git.wrap(repo)) {
                try {
                    if (!changes.getFailedPaths().isEmpty()) {
                        // Some items failed publish, let's not commit those changes
                        ResetCommand resetCommand = git.reset();
                        changes.getFailedPaths().forEach(resetCommand::addPath);
                        retryingRepositoryOperationFacade.call(resetCommand);

                        // Clean repo is needed for new files failures
                        retryingRepositoryOperationFacade.call(git.clean().setCleanDirectories(true).setForce(true));
                        // Checkout for updates
                        retryingRepositoryOperationFacade.call(git.checkout().addPaths(List.copyOf(changes.getFailedPaths())));
                    }
                    // commit all files
                    String commitMessage = StringUtils.isNotEmpty(comment) ? comment : helper.getCommitMessage(REPO_PUBLISH_ALL_COMMIT_MESSAGE);
                    retryingRepositoryOperationFacade.call(git.commit()
                                                              .setMessage(commitMessage)
                                                              .setAllowEmpty(false));
                    // checkout target branch
                    checkoutBranch(git, publishingTarget);
                    // merge from temp branch
                    retryingRepositoryOperationFacade.call(git.merge()
                                                              .setCommit(true)
                                                              .include(repo.findRef(inProgressBranchName)));
                } catch (EmptyCommitException e) {
                    logger.info("No changes detected in site '{}' for target '{}'", siteId, publishingTarget);

                    // checkout target branch
                    checkoutBranch(git, publishingTarget);
                }

                // delete temp branch
                retryingRepositoryOperationFacade.call(git.branchDelete()
                                                          .setBranchNames(inProgressBranchName));
            } catch (GitAPIException | IOException e) {
                logger.error("Failed to publish changes from site '{}' to target '{}'", siteId, publishingTarget, e);
                throw new ServiceLayerException(format("Failed to publish changes from site '%s' to target '%s'",
                        siteId, publishingTarget), e);
            }

            logger.info("Completed Publish All for site '{}' to target '{}'", siteId, publishingTarget);
        } finally {
            // unlock the repo in any case
            generalLockService.unlock(repoLockKey);
        }
    }

    @Override
    public void cancelPublishAll(String siteId, String publishingTarget) throws ServiceLayerException {
        String repoLockKey = helper.getPublishedRepoLockKey(siteId);
        Repository repo = helper.getRepository(siteId, GitRepositories.PUBLISHED);
        try (Git git = Git.wrap(repo)) {
            resetIfNeeded(repo, git);

            // go batch to the target branch if it exists
            if (branchExists(repo, publishingTarget)) {
                checkoutBranch(git, publishingTarget);

                String inProgressBranchName = publishingTarget + IN_PROGRESS_BRANCH_NAME_SUFFIX;
                deleteBranches(git, inProgressBranchName);
            }
        } catch (GitAPIException | IOException e) {
            logger.error("Failed to cancel publishing changes from site '{}' to target '{}'",
                    siteId, publishingTarget, e);
            throw new ServiceLayerException(format("Failed to cancel publishing changes from site '%s' to target '%s'",
                    siteId, publishingTarget), e);
        } finally {
            generalLockService.unlock(repoLockKey);
        }
    }

    @Override
    public List<ItemVersion> getContentItemHistory(String site, String path) throws IOException, GitAPIException {
        List<ItemVersion> versionHistory = new ArrayList<>();
        final String gitPath = helper.getGitPath(path);
        String repoLockKey = helper.getSandboxRepoLockKey(site);
        Repository repo = helper.getRepository(site, SANDBOX);
        generalLockService.lock(repoLockKey);
        try (Git git = Git.wrap(repo)) {
            DiffConfig diffConfig = repo.getConfig().get(DiffConfig.KEY);
            final RevWalk revWalk = new RevWalk(git.getRepository());
            revWalk.setTreeFilter(FollowFilter.create(gitPath, diffConfig));
            revWalk.markStart(revWalk.parseCommit(repo.resolve(HEAD)));
            revWalk.sort(RevSort.TOPO);
            String currentPath = gitPath;
            boolean revertible = true;
            for (RevCommit revCommit : revWalk) {
                ItemVersion version = new ItemVersion();
                version.setRevertible(revertible);
                version.setPath(prependIfMissing(currentPath, FILE_SEPARATOR));
                version.setVersionNumber(revCommit.getName());
                version.setCommitter(revCommit.getAuthorIdent().getName());
                version.setModifiedDate(
                        Instant.ofEpochSecond(revCommit.getCommitTime()).atZone(UTC));
                version.setComment(revCommit.getFullMessage());
                try {
                    DiffEntry diffEntry = helper.getDiffEntry(repo, revCommit, currentPath);
                    if (!StringUtils.equals(currentPath, diffEntry.getOldPath())) {
                        if (StringUtils.equals(diffEntry.getOldPath(), DiffEntry.DEV_NULL)) {
                            currentPath = null;
                        } else {
                            currentPath = diffEntry.getOldPath();
                            revertible = false;
                        }
                    }
                } catch (NoChangesForPathException e) {
                    logger.error("Failed to get diff entry for path '{}' in commit '{}'", currentPath, revCommit.getName(), e);
                }
                // Set this after the diff entry is retrieved, so that the old path is set correctly
                version.setOldPath(prependIfMissing(currentPath, FILE_SEPARATOR));
                versionHistory.add(version);
                if (currentPath == null) {
                    // We have reached the latest creation of a file in this path
                    break;
                }
            }
        } finally {
            generalLockService.unlock(repoLockKey);
        }
        return versionHistory;
    }

    @Override
    public List<String> getCommitIdsBetween(final String site, final String commitFrom, final String commitTo) throws IOException {
        List<String> result = new ArrayList<>();
        String repoLockKey = helper.getSandboxRepoLockKey(site);
        Repository repo = helper.getRepository(site, SANDBOX);
        generalLockService.lock(repoLockKey);
        try (Git git = Git.wrap(repo)) {
            // git log --first-parent --reverse commitFrom..commitTo
            RevWalk revWalk = new RevWalk(git.getRepository());
            revWalk.setFirstParent(true);
            revWalk.markStart(revWalk.parseCommit(repo.resolve(commitTo)));
            revWalk.setRevFilter(new RevFilter() {
                @Override
                public boolean include(RevWalk walker, RevCommit commit) throws StopWalkException {
                    if (!commit.getName().equals(commitFrom)) {
                        return true;
                    }
                    throw StopWalkException.INSTANCE;
                }

                @Override
                public RevFilter clone() {
                    return this;
                }
            });
            revWalk.sort(TOPO_KEEP_BRANCH_TOGETHER);
            revWalk.sort(REVERSE, true);

            for (RevCommit revCommit : revWalk) {
                result.add(revCommit.getName());
            }
        } finally {
            generalLockService.unlock(repoLockKey);
        }
        return result;
    }

    @Override
    public List<String> getIntroducedCommits(String site, String baseCommit, String commitId) throws IOException, GitAPIException {
        List<String> result = new ArrayList<>();
        String repoLockKey = helper.getSandboxRepoLockKey(site);
        Repository repo = helper.getRepository(site, SANDBOX);
        generalLockService.lock(repoLockKey);
        try (Git git = Git.wrap(repo)) {
            RevCommit revCommitBase = repo.parseCommit(repo.resolve(baseCommit));
            RevCommit revCommit = repo.parseCommit(repo.resolve(commitId));

            git.log().addRange(revCommitBase, revCommit).call().forEach(commit -> {
                result.add(commit.getName());
            });
        } finally {
            generalLockService.unlock(repoLockKey);
        }
        return result;
    }

    @Override
    public void duplicateSite(String sourceSiteId, String siteId, String sourceSandboxBranch, String sandboxBranch) throws IOException, ServiceLayerException {
        String repoLockKey = helper.getSandboxRepoLockKey(sourceSiteId);
        generalLockService.lock(repoLockKey);

        try {
            Path sourceSandboxPath = helper.buildRepoPath(SANDBOX, sourceSiteId);
            Path destSandboxPath = helper.buildRepoPath(SANDBOX, siteId);
            if (destSandboxPath.toFile().exists()) {
                logger.warn("Deleting existing sandbox repository for site '{}'", siteId);
                FileUtils.deleteDirectory(destSandboxPath.toFile());
            }
            FileUtils.copyDirectory(sourceSandboxPath.toFile(), destSandboxPath.toFile());
            // Cache the repo and checkout the sandbox branch
            helper.getRepository(siteId, SANDBOX, sandboxBranch);

            if (!publishedRepositoryExists(sourceSiteId)) {
                return;
            }
            Path sourcePublishedPath = helper.buildRepoPath(PUBLISHED, sourceSiteId);
            Path destPublishedPath = helper.buildRepoPath(PUBLISHED, siteId);
            if (destPublishedPath.toFile().exists()) {
                logger.warn("Deleting existing published repository for site '{}'", siteId);
                FileUtils.deleteDirectory(destPublishedPath.toFile());
            }
            FileUtils.copyDirectory(sourcePublishedPath.toFile(), destPublishedPath.toFile());
            // Cache the repo
            Repository publishedRepo = helper.getRepository(siteId, PUBLISHED);
            if (StringUtils.equals(sourceSandboxBranch, sandboxBranch)) {
                return;
            }
            try {
                boolean create = !branchExists(publishedRepo, sandboxBranch);
                helper.checkoutBranch(publishedRepo, sourceSandboxBranch, sandboxBranch, create);
            } catch (GitAPIException e) {
                throw new ServiceLayerException(format("Failed to duplicate site '%s' to '%s'", sourceSiteId, siteId), e);
            }
        } finally {
            generalLockService.unlock(repoLockKey);
        }
    }

    public void setHelper(GitRepositoryHelper helper) {
        this.helper = helper;
    }

    public void setStudioConfiguration(StudioConfiguration studioConfiguration) {
        this.studioConfiguration = studioConfiguration;
    }

    public void setUserServiceInternal(UserServiceInternal userServiceInternal) {
        this.userServiceInternal = userServiceInternal;
    }

    public void setRemoteRepositoryDAO(RemoteRepositoryDAO remoteRepositoryDAO) {
        this.remoteRepositoryDAO = remoteRepositoryDAO;
    }

    public void setEncryptor(TextEncryptor encryptor) {
        this.encryptor = encryptor;
    }

    public void setContextManager(ContextManager contextManager) {
        this.contextManager = contextManager;
    }

    public void setContentStoreService(ContentStoreService contentStoreService) {
        this.contentStoreService = contentStoreService;
    }

    public void setGeneralLockService(GeneralLockService generalLockService) {
        this.generalLockService = generalLockService;
    }

    public void setSiteService(SiteService siteService) {
        this.siteService = siteService;
    }

    public void setPublishRequestDao(PublishRequestDAO publishRequestDao) {
        this.publishRequestDao = publishRequestDao;
    }

    public void setItemServiceInternal(ItemServiceInternal itemServiceInternal) {
        this.itemServiceInternal = itemServiceInternal;
    }

    public void setRetryingRepositoryOperationFacade(RetryingRepositoryOperationFacade retryingRepositoryOperationFacade) {
        this.retryingRepositoryOperationFacade = retryingRepositoryOperationFacade;
    }

    public void setRetryingDatabaseOperationFacade(RetryingDatabaseOperationFacade retryingDatabaseOperationFacade) {
        this.retryingDatabaseOperationFacade = retryingDatabaseOperationFacade;
    }

    public void setPublishingProgressServiceInternal(PublishingProgressServiceInternal publishingProgressServiceInternal) {
        this.publishingProgressServiceInternal = publishingProgressServiceInternal;
    }

    public void setServicesConfig(ServicesConfig servicesConfig) {
        this.servicesConfig = servicesConfig;
    }

    public void setScriptRunnerFactory(StudioDBScriptRunnerFactory scriptRunnerFactory) {
        this.scriptRunnerFactory = scriptRunnerFactory;
    }

}
