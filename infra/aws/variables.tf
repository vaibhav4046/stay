variable "region" {
  type    = string
  default = "eu-west-2" # London
}

variable "name" {
  type    = string
  default = "stay"
}

variable "domain_name" {
  type        = string
  description = "Public host name, for example stay.example.org. You point its DNS record at the load balancer."
}

variable "certificate_arn" {
  type        = string
  description = "An ACM certificate for domain_name in the same region."
}

variable "alert_email" {
  type        = string
  description = "Who gets the budget alert."
}

variable "budget_usd" {
  type    = number
  default = 80
}

variable "image_tag" {
  type    = string
  default = "latest"
}

variable "password_version" {
  type        = number
  default     = 1
  description = "Add 1 to make new database and session passwords at the next apply."
}

variable "secret_parameter_arns" {
  type        = map(string)
  default     = {}
  description = "Environment name to SSM SecureString ARN, for provider keys such as GROQ_API_KEY. You create these yourself."
}
