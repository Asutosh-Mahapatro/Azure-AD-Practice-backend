using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using System.Security.Claims;

namespace MegaMap.WebApi.Controllers;

[ApiController]
[Route("api/[controller]")]
public class UserController : ControllerBase
{
    [Authorize]
    [HttpGet("me")]
    public IActionResult Me()
    {
        var name = User.FindFirst(ClaimTypes.Name)?.Value;

        return Ok(new
        {
            Message = "Protected API reached",
            Name = name
        });
    }
}