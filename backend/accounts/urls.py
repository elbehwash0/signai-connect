from django.urls import path
from . import views

urlpatterns = [
    path('register/', views.register_view, name='register'),
    path('login/', views.login_view, name='login'),
    path('google-auth/', views.google_auth_view, name='google-auth'),
    path('posts/', views.posts_view, name='posts'),
    path('posts/<int:pk>/', views.post_detail_view, name='post-detail'),
    path('posts/<int:pk>/react/', views.react_post_view, name='react-post'),
    path('posts/<int:pk>/comments/', views.add_comment_view, name='add-comment'),
    path('comments/<int:pk>/', views.comment_detail_view, name='comment-detail'),
    path('comments/<int:pk>/like/', views.like_comment_view, name='like-comment'),
    path('notifications/', views.notifications_view, name='notifications'),
    path('notifications/mark-read/', views.mark_notifications_read_view, name='mark-notifications-read'),
    path('users/', views.search_users_view, name='search-users'),
    path('users/<int:pk>/profile/', views.user_profile_view, name='user-profile'),
    path('users/<int:pk>/follow/', views.follow_user_view, name='follow-user'),
    path('users/update-profile/', views.update_profile_view, name='update-profile'),
    path('admin/stats/', views.admin_stats_view, name='admin-stats'),
    path('admin/users/', views.admin_users_view, name='admin-users'),
    path('admin/users/create/', views.admin_create_user_view, name='admin-create-user'),
    path('admin/users/<int:pk>/toggle-active/', views.admin_toggle_active_view, name='admin-toggle-active'),
    path('admin/users/<int:pk>/delete/', views.admin_delete_user_view, name='admin-delete-user'),
    path('admin/users/<int:pk>/change-role/', views.admin_change_role_view, name='admin-change-role'),
]
