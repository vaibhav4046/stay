output "load_balancer_dns_name" {
  value = aws_lb.app.dns_name
}

output "repository_url" {
  value = aws_ecr_repository.app.repository_url
}
