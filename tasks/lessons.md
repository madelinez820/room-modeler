# Lessons

- **Ask for the quality bar before architecting.** "Interactive room from a photo" turned into "hyperrealistic" after the first plan was written. Ask "how real does the output need to look?" up front for anything visual.
- **Every model choice in a plan needs a stated reason.** When the user asked "what's the best model according to benchmarks", I benchmarked the image-edit step but left the reconstruction step on an unjustified default; the user caught it. Justify (or explicitly mark as unbenchmarked) each model in the plan, not just the one under discussion.
- **Include thinking tokens in cost estimates.** First Claude cost estimate ignored thinking output; corrected estimate was ~4x higher.
