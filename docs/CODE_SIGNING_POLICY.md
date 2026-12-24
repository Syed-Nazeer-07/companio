# Code signing policy

**Status:** current Companio releases are **not signed**. The project intends to apply to [SignPath Foundation](https://signpath.org/). This page changes when a signed release exists.

Once the project is accepted: free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## What gets signed

Only `Companio.exe` and the Companio installer, built from this repository by GitHub Actions on GitHub-hosted runners. Bundled third-party programs, such as `whisper-cli.exe`, are not signed with the project's certificate.

## Team

| Role | Member |
|---|---|
| Author and reviewer | [Syed-Nazeer-07](https://github.com/Syed-Nazeer-07) |
| Approver | [Syed-Nazeer-07](https://github.com/Syed-Nazeer-07) |

Changes from anyone else are reviewed before they are merged. Every signing request is approved by hand.

## Privacy policy

Companio has no accounts, analytics or telemetry, and the project runs no server that receives your data. History, memory and settings stay on your PC. Voice is transcribed on your PC.

Companio uses the network only when you ask it to:

| You do this | Data goes to |
|---|---|
| Download a model or speech engine | Hugging Face or GitHub |
| Check for updates | GitHub |
| Search or open a website, or play a video | That website, such as Google or YouTube |
| Turn on Cloud AI with your own key | The provider you choose receives your prompts, and recent conversation or screen text if you include them |

Each service's own privacy policy applies to what it receives. Uninstall Companio from **Windows Settings > Apps > Installed apps**.
