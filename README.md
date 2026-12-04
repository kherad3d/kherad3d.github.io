# Mohammad Kherad · Portfolio

## Publish on GitHub Pages

Create a public repository named `USERNAME.github.io`, where USERNAME is your GitHub username. Extract the ZIP and upload its contents to the root of the repository on `main`. Keep the folders intact. In **Settings → Pages**, choose **Deploy from a branch**, then **main → /(root)** and save. GitHub will build the site with Jekyll.

## Add a project

1. Copy one Markdown file inside `_projects` and give the copy a new lowercase, hyphenated filename. Its filename becomes the page address.
2. Update the title, category, summary, role, platform and order in the top section. Lower order numbers appear first. Write the project description below the second `---` line.
3. Upload media to `assets/projects` and add applicable fields below, above the second `---` line.
4. Commit the changes to `main`. GitHub Pages rebuilds the page and its homepage card.

Optional fields:

```yaml
cover: /assets/projects/project-cover.webp
cover_alt: Front view of the final character
youtube_id: YOUR_VIDEO_ID
gallery:
  - src: /assets/projects/detail.webp
    alt: Close-up of the character's facial rig
    caption: Facial rig detail
```

The three starter projects have editable text and no media embedded. Delete unused optional fields. Edit `_layouts/project.html` to change the layout of every project. Edit `_layouts/default.html` to change the site-wide contact link.
