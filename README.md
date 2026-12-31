# CrafterCMS

CrafterCMS is a modern content management platform for building digital experience applications including:

* Single Page Applications (SPAs) using frameworks like React, Vue, and Angular
* Native mobile apps and headless applications (IOT, digital signage, wearables, etc.)
* HTML5 websites using Bootstrap or other HTML frameworks
* e-commerce front-ends
* OTT video experiences on AWS Elemental Media Services
* AR/VR applications using A-Frame

You can learn more about CrafterCMS here: https://craftercms.org.

Try CrafterCMS using a pre-built AMI (use the `authoring` AMI): https://aws.amazon.com/marketplace/seller-profile?id=6d75ffca-9630-44bd-90b4-ac0e99058995

Download a pre-built binary archive here: https://craftercms.com/download.

Read the docs here: https://craftercms.com/docs/

This repository is for developers interested in contributing to CrafterCMS, customizing their own release, or building the latest. It contains all CrafterCMS modules and helps you build the following:

1. Deployable CrafterCMS binaries
2. Docker images
3. Developer's environment so you can compile and contribute to CrafterCMS

**WARNING:** CrafterCMS source code development and building is
_only_ supported on Unix based systems. If you want to use CrafterCMS in Windows, use [Docker](https://craftercms.com/docs/current/by-role/system-admin/installation.html#docker) or install Windows Subsystem for Linux (WSL) by following the instructions [here](https://docs.microsoft.com/en-us/windows/wsl/install) then use the WSL 2 terminal for all the commands below.

**NOTE:** Crafter Studio uses its own embedded MariaDB database. External databases are deprecated and unsupported: Studio refuses to start against one unless `studio.db.allowExternal: true` is set, and that setting will be removed in a future release.

# 1. Initial Setup

Please make sure your system meets the prerequisites:
https://craftercms.com/docs/current/by-role/system-admin/installation.html#requirements

Let's begin :)

If you're building deployable CrafterCMS binaries, we'll clone the tag where the tag is the release you want to build. For example, if we want to build CrafterCMS version 4.4.4, we'll check the [CrafterCMS tags list](https://github.com/craftersoftware/craftercms/tags) to get the tag for the version we want, which is `v4.4.4` for our example:

```bash
git clone --branch v4.4.4 https://github.com/craftersoftware/craftercms.git
```

OR

If you would like to contribute to CrafterCMS, to build a developer's environment, we'll need to clone the develop branch (default):

```bash
git clone https://github.com/craftersoftware/craftercms.git
```

For more information on CrafterCMS Git Workflow, please review [CrafterCMS Git Workflow](https://github.com/craftersoftware/craftercms/blob/develop/GIT_WORKFLOW.md).

## GitHub Packages credentials

Building from source requires a GitHub username and a **classic personal access
token** with `read:packages` and read access to the three publishing repositories.
GitHub requires authentication even for public Maven packages. Configure these
in your user-level `~/.gradle/gradle.properties` (never commit the token):

```properties
gpr.user=YOUR_GITHUB_USERNAME
gpr.key=YOUR_CLASSIC_PERSONAL_ACCESS_TOKEN
```

Alternatively set `GITHUB_ACTOR` and `GITHUB_TOKEN`; `GPR_TOKEN` is also accepted
when `GITHUB_TOKEN` is unset. The same credentials authenticate the MariaDB4j
application JAR and checksum download used to assemble the distribution.

| Fork | Maven endpoint |
| --- | --- |
| MariaDB4j | `https://maven.pkg.github.com/craftersoftware/mariadb4j` |
| Hazelcast | `https://maven.pkg.github.com/craftersoftware/hazelcast` |
| Handlebars | `https://maven.pkg.github.com/craftersoftware/handlebars.java` |

Only the fork coordinates are routed to these endpoints, including their
parent POMs and native binaries. Ordinary dependencies continue to use Maven
Central. Fork dependencies intentionally do not fall back to Maven Local or
Central. MariaDB4j artifact IDs are now lowercase (for example
`org.craftercms.mariaDB4j:mariadb4j`); Java package and class names are unchanged.

CI must supply these credentials through its secret store. An Actions
`GITHUB_TOKEN` can publish to its own repository but must not be assumed to
read packages from other repositories: verify read access, or supply a classic
PAT with `read:packages`. Outside contributors need their own read token.

### Migration verification (ticket 1547)

Merge the three publisher PRs and publish the required artifacts **before**
merging this consumer change. Check both `develop` (v5) and `support/4.x` (v4)
in both `craftercms` and `craftercms-e`. Their current catalogs require
MariaDB4j **3.4.0.0**, including its **12.3.4** native database artifacts,
Handlebars **4.7.10**, and (enterprise) Hazelcast **5.7.0-craftercms-1**.
Include every parent POM and transitive fork artifact.

With credentials in environment variables, run from a fresh checkout:

```sh
GRADLE_USER_HOME="$(mktemp -d)" ./gradlew build deploy bundle --refresh-dependencies --info
```

A fresh checkout also avoids the separate `downloads/` cache. Inspect the logs
to confirm that fork artifacts and the MariaDB4j application JAR come from
GitHub Packages. Do not mark migration complete until all four builds pass.

# 2. Summary of Commands and Options

## 2.1 Commands

* `download` Download dependencies
* `selfUpdate` Update the parent project (`craftercms`)
* `clean` Clean modules
* `build` Build modules
* `deploy` Deploy modules
* `upgrade` Upgrade modules (same as `selfUpdate`, `clean`, `build`, `deploy`)
* `start` Start CrafterCMS
* `stop` Stop CrafterCMS
* `status` Report status on running environments if any
* `bundle` Create deployable binaries
* `buildAuthoringTomcat` Build an authoring Docker image
* `buildDeliveryTomcat` Build a delivery Docker image
* `buildDeployer` Build a deployer Docker image
* `buildGitSshServer` Build a Git SSH server Docker image
* `buildGitHttpServer` Build a Git HTTP server Docker image
* `buildLogRotate` Build a LogRotate Docker image
* `buildMainImages` Build the main Docker images
* `buildAllImages` Build all the Docker images
* `deleteDockerArtifacts` Delete all Docker artifacts (CrafterCMS and non-CrafterCMS, including containers, images, and volumes)

## 2.2 Options

* `overwriteChangedFiles`: Update and overwrite the deployed environment (authoring or delivery) files (binaries, configuration, etc.), default `true`
* `refreshEnv`: Update the deployed environment (authoring or delivery) with any changes to the scripts, default `false`
* `overwriteArtifact`: Update and overwrite the downloaded artifacts (example: OpenSearch, Tomcat, ...) that's cached in the downloads folder by downloading it again, default `false`
* `gitRemote`: Git remote name to use in cloned modules, default `origin`
* `gitBranch`: Git branch to use when cloning modules, default `develop` (for develop branch)
* `startSearch` or `withSearch`: start OpenSearch, default `true`
* `bundlesDir`: Where to deposit binaries, default `./bundles`
* `downloadGrapes`: Download Grapes ahead of time (useful when no public Internet is available), default `true`
* `downloadDir`: Where to store downloads, default `./downloads`
* `authoringEnvDir`: Where to store the authoring environment, default `./crafter-authoring`
* `deliveryEnvDir`: Where to store the delivery environment, default `./crafter-delivery`
* `currentPlatform`: What platform to build to (`linux` or `darwin`), default is the build machine's OS
* `currentArch`: What arch to build to (`aarch64` or `x86_64`), default is the build machine's arch
* `pushDockerImages`: Push the Docker images to DockerHub (if you have the right permissions), default `false`
* `tagDockerImages`: Tag the Docker images with the tag provided (if you have the right permissions), default is not to tag
* `rootlessDockerImages`: Docker images without using root at runtime, default `false`
* `dockerTag`: Tag used to build a Docker image, typically the version number, e.g. `5.0.0`
* `dockerAuthoringBundle`: Use to point to an external authoring bundle from which to build the Docker images. This can be a remote URL, a local `.tar.gz` file path, or an expanded bundle path.
* `dockerDeliveryBundle`: Use to point to an external delivery bundle from which to build the Docker images. This can be a remote URL, a local `.tar.gz` file path, or an expanded bundle path.

# 3. Build Deployable Binaries

To build deployable and distributable binaries of CrafterCMS, use the Gradle task `bundle`. This task will generate `.tar.gz` files ready to be deployed to any system.

Before using `bundle` task make sure that the environment has been created and deployed using gradle tasks `build` and `deploy`

Archives will be named `crafter-cms-${environment}-VERSION.tar.gz` and can be found in the `bundles` folder.

```bash
./gradlew build deploy bundle
```

To run CrafterCMS from the binary archive, unzip and follow the instructions in the binary archive's `README.txt`.

## 3.1. Build Environment Specific Binaries

CrafterCMS is a decoupled CMS, and that means you have an `authoring` environment that caters to content creators, and a different environment, `delivery`, that handles the end-users that use the experience created by the former.

To build a binary archive for a specific environment:

```bash
    ./gradlew bundle -Penv=authoring
```

Archive will be named `crafter-cms-authoring-${version}.tar.gz` and can be found in the `bundles` folder.

For the `delivery` environment, simply substitute the `env=authoring` with `env=delivery`.

## 3.2 Update, Build and Bundle from a Tag/Branch

To download, build and generate a binary archive from a given tag or branch of the source code,

1. Clone the branch/tag of craftercms that you want to work with

```bash
    git clone -b <tag or branch> https://github.com/craftersoftware/craftercms.git
```

2. Download, build and bundle the tag/branch that you want to work with

```bash
    ./gradlew build deploy bundle
```

> **_NOTE:_**
> When using a tag-based build, you're essentially cloning a point in time to build that specific version of CrafterCMS. That implies that you won't be able to update/nor push changes back.

# 4. Build a Developer's Environment

CrafterCMS comprises a number of headless API-first (GraphQL, REST, in-process)  modules that work together to provide the final solution. In this section, we'll start with the simple case of _build everything_/_run everything_, and then move on to building/hacking individual modules.

## 4.1. Build, Start and Stop All

### 4.1.1. Build All

Build all CrafterCMS modules

```bash
    ./gradlew build deploy
```

### 4.1.2. Start All

Start CrafterCMS,

 ```bash
    ./gradlew start
```

You can now point your browser to [http://localhost:8080/studio](http://localhost:8080/studio) and start using CrafterCMS. To get started with your first CrafterCMS experience, you can follow this guide: [Your First Templated Project](https://craftercms.com/docs/current/getting-started/your-first-project/templated.html) or [Your First Headless Project](https://craftercms.com/docs/current/getting-started/your-first-project/headless.html).

> **_NOTE:_**
* The authoring environment runs on port `8080`, a great place to start, while the delivery environment runs on port `9080`.

### 4.1.3. Stop All

Stop CrafterCMS,

```bash
    ./gradlew stop
```

### 4.2. Two Environments: Authoring vs Delivery

You might have noticed that you essentially have two environments built and running: `authoring` and `delivery`. CrafterCMS is a decoupled CMS, and that means you have an `authoring` environment that caters to content creators, and a different environment, `delivery`, that handles the end-users that use the experience created by the former.

As a developer, you can use an `authoring` environment for most tasks without the need to run a `delivery` environment. It's important to note that `delivery` essentially runs the same software that's in `authoring` except Crafter Studio (the authoring tools).
By default, this project will build both environments unless instructed otherwise. The `authoring` environment runs at [http://localhost:8080/studio](http://localhost:8080/studio), whereas the `delivery` environment runs at [http://localhost:9080/](http://localhost:9080/).

### 4.2.1. Build, Start, and Stop a Specific Environment

To build, start and stop one of the two environments is similar to building/starting/stopping All.

#### Authoring

```bash
    ./gradlew build deploy -Penv=authoring
    ./gradlew start -Penv=authoring
    ./gradlew stop -Penv=authoring
```

#### Delivery

```bash
    ./gradlew build deploy -Penv=delivery
    ./gradlew start -Penv=delivery
    ./gradlew stop -Penv=delivery
```

### 4.3. Crafter Modules

The mechanics for working with a single module are similar to working with _all_, with one exception: You can deploy a module to one or both environments (`authoring`/`delivery`).

CrafterCMS comprises the following modules (among others):

* [`engine`](https://craftercms.com/docs/current/reference/modules/engine.html)
* [`studio`](https://craftercms.com/docs/current/reference/modules/studio.html)
* [`deployer`](https://craftercms.com/docs/current/reference/modules/deployer.html)

You'll find these projects under the root project directory and ready for you to contribute to in the folder `{Project Root}/{module}`.

### 4.3.1. Forking the Repository

Start by forking this repository. You can follow the [GitHub instructions](https://help.github.com/articles/fork-a-repo/).
The next step is to switch the origin URL to your fork; see [these GitHub instructions](https://help.github.com/articles/changing-a-remote-s-url/).
Then add an upstream remote pointing at the main [craftersoftware/craftercms](https://github.com/craftersoftware/craftercms) repo. Follow [these steps](https://help.github.com/articles/fork-a-repo/#step-3-configure-git-to-sync-your-fork-with-the-original-spoon-knife-repository)
to make it happen.
You can now work in your local system, and build/deploy and ultimately push to your fork. We welcome code contributions, so please do send us pull-requests.

To update your local clone with the latest:

```bash
    ./gradlew selfUpdate
```

### 4.3.2. Build, Deploy a Module

You can build or deploy a module by:

```bash
    ./gradlew studio:build
    ./gradlew studio:deploy -Penv=authoring
```

> **_NOTE:_**
* If you don't specify the `env` parameter, it means all environments (where applicable).
* In the current version of CrafterCMS, some services run in the same Web container, and that implies the stopping/starting of one of these services will cause other services to stop/start as well.

# 5. Advanced Topics

For more detailed information and advanced topic, please visit the [detailed documentation](https://craftercms.com/docs/current/by-role/developer/index.html).

CrafterCMS has two environments, the Authoring Environment and the Delivery Environment.

The authoring environment provides all the content management services, enabling authoring, managing and publishing of all content. It provides a comprehensive set of user-friendly features for managing and optimizing your experiences.

The delivery environment provides content delivery services. It consumes content published from your authoring environment and provides developers with the foundation for quickly building high-performance, flexible experiences.

In this section we will be discussing the scripts for the authoring and delivery environments.

## 5.1 Authoring and Delivery Environment Scripts

The CrafterCMS Authoring and Delivery scripts will help you on the basic startup and shutdown of the services needed to run a healthy *Authoring environment* and *Delivery environment* with the following scripts:

| **Script**      | ``crafter.sh``                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
|-----------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Description** | Main Script to start and stop all needed Services to have a functional CrafterCMS *Authoring/Delivery Environment* <br>To log the output of the script to a file, set the environment variable CRAFTER_SCRIPT_LOG to point to a log file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Synopsis**    | ``crafter.sh start``\|``stop``\|``debug``\|``help``                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Arguments**   | ``start [skipSearch] [tailTomcat]``<br>Starts all CrafterCMS services in this order: Crafter Deployer, OpenSearch, Apache Tomcat<br>&nbsp;&nbsp;&nbsp;&nbsp;If `skipSearch` is specified OpenSearch will not be started.<br>&nbsp;&nbsp;&nbsp;&nbsp;If `tailTomcat` is specified, Tomcat will be tailed and Crafter will shutdown when the script terminates.<br><br>``stop``  Stops all CrafterCMS services in the same order as they start.<br><br>``debug [skipSearch]``<br>Starts all CrafterCMS services with the JAVA remote debug port 5000 for Crafter Deployer, and 8000 for Apache Tomcat for the *Authoring Environment*<br>Starts all CrafterCMS services with the JAVA remote debug port 5001 for Crafter Deployer, and 9000 for Apache Tomcat for the *Delivery Environment*<br>&nbsp;&nbsp;&nbsp;&nbsp;If `skipSearch` is specified OpenSearch will not be started.&nbsp;&nbsp;&nbsp;&nbsp;<br><br>``start_deployer``  Starts Deployer<br><br>``stop_deployer``  Stops Deployer<br><br>    ``debug_deployer``  Starts Deployer in debug mode<br><br>``restart_deployer``  Restarts Deployer<br><br>``start_search``  Starts OpenSearch<br><br>``stop_search``  Stops OpenSearch<br><br>``debug_search``  Starts OpenSearch in debug mode<br><br>``restart_search``  Restarts OpenSearch<br><br>``start_tomcat``  Starts Apache Tomcat<br><br>``stop_tomcat``  Stops Apache Tomcat<br><br>``debug_tomcat``  Starts Apache Tomcat in debug mode<br><br>``restart_tomcat`` Restarts Apache Tomcat<br><br>``restart_debug_tomcat``  Restarts Apache Tomcat in debug mode<br><br>``status``  Prints the status of all CrafterCMS subsystems<br><br>``status_engine``  Prints the status of Crafter Engine<br><br>``status_studio``  Prints the status of Crafter Studio<br><br>``status_deployer``  Prints the status of Crafter Deployer<br><br>``status_search``  Prints the status of OpenSearch<br><br>``status_mariadb``  Prints the status of MariaDb<br><br>``backup <name>``  Perform a backup of all data, including `$CRAFTER_DATA_DIR/security/`<br><br>``restore <file>``  Perform a restore of all data, including `$CRAFTER_DATA_DIR/security/` when the archive contains it. Restore onto a new host before the first start so the restored configuration encryption key and salt are used.<br><br>``upgradedb``  Perform database upgrade (mariadb-upgrade) |

| **Synopsis**    | ``startup.sh``                                                                              |
|-----------------|---------------------------------------------------------------------------------------------|
| **Description** | Starts all needed Services to have a functional CrafterCMS *Authoring/Delivery Environment* |

| **Synopsis**    | ``shutdown.sh``                                                                            |
|-----------------|--------------------------------------------------------------------------------------------|
| **Description** | Stops all needed Services to have a functional CrafterCMS *Authoring/Delivery Environment* |

| **Synopsis**    | ``debug.sh``                                                                                                                                                                                                         |
|-----------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Description** | Starts all needed Services to have a functional CrafterCMS *Authoring/Delivery Environment* with the JAVA remote debug ports open and listening port 5000/5001 for Crafter Deployer, and 8000/9000 for Apache Tomcat |

| **Script**      | ``deployer.sh``                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
|-----------------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Description** | Script located in *$CRAFTER_HOME/bin/crafter-deployer* which will start,stop Crafter Deployer for the *Authoring/Delivery* environment                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Synopsis**    | ``deployer.sh start``\|``stop``\|``debug``\|``help``                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Arguments**   | ``start`` Starts all CrafterCMS services in this order Crafter Deployer OpenSearch, Apache Tomcat<br><br>``stop``  Stops all CrafterCMS services in the same order as they start.<br><br>``debug`` Start all CrafterCMS services with the JAVA remote debug port 5000 for Crafter Deployer, and 8000 for Apache Tomcat for the *Authoring Environment* <br>Starts all CrafterCMS services with the JAVA remote debug port 5001 for Crafter Deployer, and 9000 for Apache Tomcat for the *Delivery Environment*<br><br>``help``  Prints script help |

<br><br>
For more information on environment variables used by ``crafter.sh``, see [CrafterCMS Environment Variables](https://craftercms.com/docs/current/by-role/system-admin/configuration.html#environment-variables)
<br><br>
Let's look at an example on how to start an authoring environment using the scripts we discussed above. To start the authoring environment, go to your CrafterCMS install folder then run the following:

```bash
   cd crafter-authoring
   ./startup.sh
```

What the above does is go to your authoring environment folder, then run the startup script.

To stop the authoring environment:

```bash
   ./shutdown.sh
```

### 5.1.1 Other Scripts

For more information about Apache Tomcat, and OpenSearch please refer to the following:

* [Tomcat Script documentation](https://tomcat.apache.org/tomcat-11.0-doc/RUNNING.txt)
* [OpenSearch documentation](https://opensearch.org/docs/latest/)

## 5.2 Gradle Authoring and Delivery Environment Scripts

As we have seen in the getting started section above, to run a gradle task, we run the following from the root of the project:

```bash
   ./gradlew command [-Penv={env}]
```
```bash
   ./gradlew module:task [-Penv={env}]
```
e.g.:
```bash
   ./gradlew engine:deploy -Penv=authoring
```

Here's a list of commands (Gradle tasks) available:

| Command<br>``command`` | Description                                                                                    | Env Options<br>``env``  | Applies to modules                                                                                                                                                                                                                                                    |
|------------------------|------------------------------------------------------------------------------------------------|-------------------------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| build                  | Build all modules<br>                 | None  | Yes                                            |
| deploy                 | Deploy module/s or an entire environment                                                       | authoring<hr>delivery   | Yes |
| bundle                 | Build deployable and distributable binaries                                                    | authoring <hr> delivery | No                                                                                                                                                                                                                                                          |
| start                  | Start CrafterCMS                                                                               | authoring <hr> delivery | No                                                                                                                                                                                                                                                          |
| stop                   | Stop CrafterCMS                                                                                | authoring <hr> delivery | No                                                                                                                                                                                                                                                          |
| upgrade                | Upgrades the installed Tomcat version, etc., without deleting your data then builds and deploys | None  | No                                                                                                                                                                                                                                                          |
| selfUpdate             | Updates the CrafterCMS project (gradle)                                                        | None  | No                                                                                                                                                                                                                                                          |
| clean                  | Delete all compiled objects                                                                    | None  |  Yes                                                                                                                                                                                                                                                          |

> **_NOTE:_**
* If you don't specify the ``env`` parameter, it means all environments (where applicable).
* In the current version of CrafterCMS, some services run in the same Web container, and that implies the stopping/starting of one of these services will cause other services to stop/start as well.
* List the modules and the tasks to build multiple modules in the same command: ``./gradlew engine:build studio:build``
* Use `-p module` to run multiple tasks for a module: ``./gradlew -p studio clean build deploy -Penv=authoring``
* The ``clean`` command does not delete previously built environment folders ``crafter-authoring`` and ``crafter-delivery``. To build a fresh copy of these two, backup your custom data and delete both folders manually.

<br><br>
Let's see some examples of running Gradle tasks here.

### 5.2.1 BUILD

To build the authoring and delivery environments, run the following:

```bash
   ./gradlew build
```

The Gradle task above will:

1. Download the dependencies
2. Build all CrafterCMS modules from the source

	- ``crafter-authoring``
	- ``crafter-delivery``

To build a module (all module options for task ``build`` are listed in the table above), run the following (we'll build the module *studio* in the example below):

```bash
   ./gradlew studio:build
```

To build an environment, run the following (we'll build the authoring environment in the example below:

```bash
   ./gradlew build -Penv=authoring
```

### 5.2.2 START

To start an environment, run the following:

```bash
   ./gradlew start [-Penv={env}]
```

For an alternative to start an environment, run the following:

```bash
   cd crafter-{env}
   ./startup.sh
```

The options above will:

For the *Authoring Environment*:

* The above will start the authoring environment with the default port 8080

For the *Delivery Environment*:

* The above will start the delivery environment with the default port 9080

Here's an example starting a delivery environment:

```bash
   ./gradlew start -Penv=delivery
```

### 5.2.3 STOP

To stop an environment, run the following:

```bash
   ./gradlew stop [-Penv={env}]
```

For an alternative to stop an environment, run the following:

```bash
   cd crafter-{env}
   ./shutdown.sh
```

### 5.2.4 BUNDLE

The Gradle task ``bundle`` will build deployable and distributable binaries of CrafterCMS for the authoring and/or delivery environments. This will generate tar files ready to be unarchived and run.

```bash
   ./gradlew bundle [-Penv={env}]
```

Binaries will be saved as ``crafter-cms-authoring-VERSION.tar.gz`` for the *Authoring Environment* and ``crafter-cms-delivery-VERSION.tar.gz`` for the *Delivery Environment* in the ``bundles`` folder

Using the common task property ``env`` lets you select what environment (authoring or delivery) will be generated.

Let's look at an example using the task property mentioned above:

```bash
    ./gradlew bundle -Penv=authoring
```

The command above will generate an authoring binary archive in the bundles folder named ``crafter-cms-authoring-VERSION.tar.gz``.

