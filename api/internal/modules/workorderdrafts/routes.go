package workorderdrafts

import (
	"humphreys/api/internal/middleware"

	"github.com/gin-gonic/gin"
)

func RegisterRoutes(authed *gin.RouterGroup, h *Handler) {
	group := authed.Group("/work-order-drafts")
	group.GET("", middleware.RequirePermission("work_orders:read"), h.List)
	group.POST("", middleware.RequirePermission("work_orders:update"), h.Create)
	group.PATCH("/:id", middleware.RequirePermission("work_orders:update"), h.Update)
	group.DELETE("/:id", middleware.RequirePermission("work_orders:update"), h.Delete)
}
