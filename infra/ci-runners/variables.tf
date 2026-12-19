variable "aws_region" {
  # nosemgrep: rules.semgrep-operations.bps.ar059.retired-aws-region-runtime -- Opt-in Bucket-C ci-spot Terraform variable retained pending zero-runner sign-off.
  description = "Region for the runners. ap-south-1 is the owner's region for every BuildProveShip resource."
  type        = string
  # nosemgrep: rules.semgrep-operations.bps.ar059.retired-aws-region-runtime -- Opt-in Bucket-C ci-spot Terraform default retained pending zero-runner sign-off.
  default     = "ap-south-1"
}

variable "prefix" {
  description = "Name prefix for every resource the module creates."
  type        = string
  default     = "ci-spot"
}

variable "runner_label" {
  description = "The single label jobs use to reach these runners (the `spot-runner` input of the shared CI)."
  type        = string
  default     = "ci-spot"
}

variable "max_runners" {
  description = "Hard ceiling on concurrent runner instances. AWS budget alerts do not stop spending, so this is the real cost cap (owner decision, 28 Nov 2026: 2)."
  type        = number
  default     = 2

  validation {
    condition     = var.max_runners >= 1 && var.max_runners <= 4
    error_message = "max_runners must stay between 1 and 4 (the owner approved up to 4 on 30 Nov 2026); raise it further only with the owner's approval."
  }
}

variable "instance_types" {
  description = "General-purpose 2 vCPU / 8 GB spot types, tried in price-capacity-optimized order. 4 GB boxes (the c-family large types) were killed running the repo checks (RRDPLAT-143), so nothing under 8 GB belongs here. The owner chose to bring the checks under 8 GB in the repos (RRDPLAT-144 to 148) rather than pay for 16 GB boxes."
  type        = list(string)
  default     = ["m6a.large", "m7a.large", "m5a.large", "m5.large"]
}

variable "github_app" {
  description = "The runner-registration GitHub App (not the read-only router App): its numeric id, base64 private key and webhook secret. Pass through TF_VAR_github_app, never commit."
  type = object({
    id             = string
    key_base64     = string
    webhook_secret = string
  })
  sensitive = true
}
