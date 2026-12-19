---
layout: page
title: "Training deep search agents through teacher steering"
description: "Knowledge distillation through localized framework"
github: "https://github.com/djdhillxn/alphasteer"
category: 
portfolio_order: 0
portfolio_exclude: false
portfolio_tags:
    - knowledge distillation
    - large language models
    - supervised fine-tuning
portfolio_summary: |
    Developed a localized knowledge distillation framework for LLM search agents, extending vLLM to identify intervention points in failed Qwen3-8B trajectories through KL divergence with a Qwen3-32B teacher.
---
- Developed a localized knowledge distillation framework for LLM search agents, extending vLLM to identify intervention points in failed Qwen3-8B trajectories through KL divergence with a Qwen3-32B teacher.
- Fine-tuned the student exclusively on 96 OpenResearcher teacher interventions verified through successful student continuations, improving BrowseComp-Plus Pass@2 from 17.23% to 19.28% across 830 questions.
- Analyzed 3,320 evaluation trajectories, uncovering an increase in mean tool calls from 1.42 to 3.96 per attempt alongside more frequent context exhaustion and incomplete answers.