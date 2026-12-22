# Version-control workflow

Use trunk-based development. `master` is the trunk and should remain releasable.

*(Note: Upstream submodules track their own configured branches — `vendor/ulg`
on `ulg2` and `vendor/peercompute` on `main` — while this repository's trunk is
`master`.)*

## Working rules

- Integrate small, complete changes frequently. Avoid long-lived development,
  release, or integration branches.
- Start each change from current `master` on a short-lived `feature/` or `bug/`
  branch. Do not perform ongoing feature development directly on `master`.
- Keep commits focused and describe the outcome in the commit message.
- Sync with `origin/master` before integrating. Resolve conflicts on the working
  branch and rerun affected checks.
- Never force-push `master`. Do not rewrite commits already shared with others
  unless coordination and repository policy explicitly allow it.
- Preserve unrelated local changes. Do not discard or include someone else's
  work in a commit without authorization.
- Keep credentials, generated runtime state, and large disposable artifacts out
  of version control. (Built GitHub Pages artifacts in `docs/` are intentionally
  tracked on `master` for zero-CI Pages hosting.)

## Typical loop

1. **Branch from `master`.** Confirm the worktree state, update local knowledge
   of the remote, and create a short-lived `feature/` or `bug/` branch from
   current `master`. Start its detail log under `plan/log/detail/` using the
   branch-name filename convention in `plan/README.md`.
2. **Develop locally.** Work in that branch until the functionality is
   satisfactory locally. Keep commits focused and run all required checks in
   `plan/test/test.md`.
3. **Reconcile with upstream.** Check for changes in `origin/master`. If it has
   advanced, rebase the branch onto it, resolve conflicts in the branch, and
   re-verify locally.
4. **Open or update a pull request.** When the branch is current and local
   checks pass, push it and open a pull request to `master`, or update the
   existing pull request when repeating the loop.
5. **Test the deployed branch.** If a preview or GitHub Pages staging target is
   available, verify the built `docs/` bundle before merging.
6. **Merge and deploy.** Merge the verified branch into `master`, confirm the
   GitHub Pages deployment from `/docs`, and delete the merged branch.

For incomplete work that must reach `master`, keep it safe behind a feature flag
or inactive path and still pass all verification gates. Tag releases from known
commits on `master` when a durable release identifier is needed.
